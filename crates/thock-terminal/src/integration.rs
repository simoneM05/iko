//! Shell integration: the interactive shell prints invisible marks (OSC 133:
//! prompt, command start and end with its exit code; OSC 633: command text and
//! directory), and the app shows every command as a block.
//!
//! The user's own files are never touched: our scripts (`shell/`, bundled in
//! the binary) are written to a private directory and handed to the shell,
//! which reads the user's files through them. Every mark carries a random word
//! given to that shell only, so the output of a program cannot pass for one.
//!
//! zsh, bash and fish only. The others keep the plain terminal: cmd.exe has no
//! hook, and PowerShell would need `-ExecutionPolicy` or an inline script (what
//! endpoint security flags) on a console that cannot say when a program hides
//! what is typed (`input_mode`), so passwords could end up on screen.

use std::io;
use std::path::Path;

use thock_core::paths::app_home;

const SCRIPTS: [(&str, &str); 5] = [
    ("zsh/.zshenv", include_str!("../shell/zshenv.zsh")),
    ("zsh/.zprofile", include_str!("../shell/zprofile.zsh")),
    ("zsh/.zshrc", include_str!("../shell/zshrc.zsh")),
    ("bashrc.bash", include_str!("../shell/bashrc.bash")),
    ("init.fish", include_str!("../shell/init.fish")),
];

/// What to add to the shell's command line and environment.
#[derive(Debug, Default, PartialEq)]
pub struct Integration {
    pub args: Vec<String>,
    pub env: Vec<(&'static str, String)>,
}

#[derive(Debug, PartialEq, Clone, Copy)]
enum Shell {
    Zsh,
    Bash,
    Fish,
}

fn shell_of(shell_path: &str) -> Option<Shell> {
    if cfg!(windows) {
        return None;
    }
    match Path::new(shell_path).file_name()?.to_str()? {
        "zsh" => Some(Shell::Zsh),
        "bash" => Some(Shell::Bash),
        "fish" => Some(Shell::Fish),
        _ => None,
    }
}

/// The word goes into scripts and escape sequences: lowercase hex, nothing else.
fn valid_nonce(nonce: &str) -> bool {
    (16..=64).contains(&nonce.len()) && nonce.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

/// The integration of `shell_path`; None when it has none, or when the scripts
/// cannot be written (the shell then starts as it is).
pub fn prepare(shell_path: &str, nonce: &str) -> Option<Integration> {
    let shell = shell_of(shell_path).filter(|_| valid_nonce(nonce))?;
    let dir = app_home().join("shell-integration");
    if let Err(error) = write_scripts(&dir) {
        eprintln!("[terminal] shell integration not written: {error}");
        return None;
    }
    Some(for_shell(shell, nonce, &dir, std::env::var("ZDOTDIR").ok()))
}

fn for_shell(shell: Shell, nonce: &str, dir: &Path, user_zdotdir: Option<String>) -> Integration {
    let file = |name: &str| dir.join(name).to_string_lossy().into_owned();
    let mut out = Integration { args: Vec::new(), env: vec![("KITSUBI_SHELL_NONCE", nonce.to_string())] };
    match shell {
        Shell::Zsh => {
            out.env.push(("ZDOTDIR", file("zsh")));
            if let Some(user) = user_zdotdir {
                out.env.push(("KITSUBI_USER_ZDOTDIR", user));
            }
        }
        // Long options come before `-i`.
        Shell::Bash => out.args = vec!["--rcfile".into(), file("bashrc.bash")],
        Shell::Fish => {
            let path = file("init.fish").replace('\\', "\\\\").replace('\'', "\\'");
            out.args = vec!["--init-command".into(), format!("source '{path}'")];
        }
    }
    out
}

/// Writes the scripts that are missing or differ, in directories only the user
/// can enter: a shell runs what is in there.
fn write_scripts(dir: &Path) -> io::Result<()> {
    private_dir(dir)?;
    private_dir(&dir.join("zsh"))?;
    for (name, text) in SCRIPTS {
        let path = dir.join(name);
        if std::fs::read_to_string(&path).is_ok_and(|current| current == text) {
            continue;
        }
        // Whole or not at all: another shell may be reading it.
        let temp = dir.join(format!("{}.tmp", uuid::Uuid::new_v4()));
        std::fs::write(&temp, text)?;
        if let Err(error) = std::fs::rename(&temp, &path) {
            let _ = std::fs::remove_file(&temp);
            return Err(error);
        }
    }
    Ok(())
}

fn private_dir(dir: &Path) -> io::Result<()> {
    std::fs::create_dir_all(dir)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700))?;
    }
    Ok(())
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use portable_pty::{native_pty_system, CommandBuilder, PtySize};
    use std::io::{Read, Write};
    use std::path::PathBuf;
    use std::sync::mpsc;
    use std::time::{Duration, Instant};

    const NONCE: &str = "0123456789abcdef";

    struct Scratch(PathBuf);
    impl Scratch {
        fn new() -> Self {
            let dir = std::env::temp_dir().join(format!("kitsubi-shell-{}", uuid::Uuid::new_v4()));
            std::fs::create_dir_all(dir.join("home/.config/fish")).unwrap();
            Self(dir)
        }
    }
    impl Drop for Scratch {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn only_known_shells_and_a_plain_nonce() {
        assert_eq!(shell_of("/usr/bin/zsh"), Some(Shell::Zsh));
        assert_eq!(shell_of("/opt/homebrew/bin/fish"), Some(Shell::Fish));
        for other in ["/bin/sh", "/usr/bin/pwsh", "/usr/bin/nu", "bash.exe", ""] {
            assert_eq!(shell_of(other), None, "{other}");
        }
        assert!(valid_nonce(NONCE));
        for bad in ["", "abc", "0123456789ABCDEF", "0123456789abcde;", "$(touch /tmp/x)0123"] {
            assert!(!valid_nonce(bad), "{bad}");
        }
    }

    #[test]
    fn arguments_and_environment_per_shell() {
        let dir = Path::new("/home/o'neil/.kitsubi/s");
        let zsh = for_shell(Shell::Zsh, NONCE, dir, Some("/cfg/zsh".into()));
        assert!(zsh.args.is_empty());
        assert!(zsh.env.contains(&("ZDOTDIR", "/home/o'neil/.kitsubi/s/zsh".into())));
        assert!(zsh.env.contains(&("KITSUBI_USER_ZDOTDIR", "/cfg/zsh".into())));
        let none = for_shell(Shell::Zsh, NONCE, dir, None);
        assert!(none.env.iter().all(|(key, _)| *key != "KITSUBI_USER_ZDOTDIR"));
        let bash = for_shell(Shell::Bash, NONCE, dir, None);
        assert_eq!(bash.args, ["--rcfile", "/home/o'neil/.kitsubi/s/bashrc.bash"]);
        let fish = for_shell(Shell::Fish, NONCE, dir, None);
        assert_eq!(fish.args[1], r"source '/home/o\'neil/.kitsubi/s/init.fish'");
    }

    #[test]
    fn scripts_are_private_and_repaired() {
        use std::os::unix::fs::PermissionsExt;
        let scratch = Scratch::new();
        let dir = scratch.0.join("s");
        write_scripts(&dir).unwrap();
        std::fs::write(dir.join("zsh/.zshrc"), "tampered").unwrap();
        write_scripts(&dir).unwrap();
        for (name, text) in SCRIPTS {
            assert_eq!(std::fs::read_to_string(dir.join(name)).unwrap(), text);
        }
        for path in [dir.clone(), dir.join("zsh")] {
            assert_eq!(std::fs::metadata(path).unwrap().permissions().mode() & 0o777, 0o700);
        }
    }

    /// Starts the real shell with the user's files in a home of its own, types
    /// each line once the shell is ready again, and returns all it printed.
    fn run(shell: Shell, name: &str, lines: &[&str]) -> Option<String> {
        let bin = ["/bin", "/usr/bin", "/usr/local/bin", "/opt/homebrew/bin"]
            .iter()
            .map(|dir| format!("{dir}/{name}"))
            .find(|path| Path::new(path).is_file())?;
        let scratch = Scratch::new();
        let home = scratch.0.join("home");
        let rc = "alias hi='echo from-alias'\n";
        std::fs::write(home.join(".zshenv"), "export FROM_ZSHENV=yes\n").unwrap();
        std::fs::write(home.join(".zshrc"), format!("{rc}precmd() {{ LAST=$? }}\n")).unwrap();
        std::fs::write(home.join(".bashrc"), format!("{rc}PROMPT_COMMAND='LAST=$?'\n")).unwrap();
        std::fs::write(home.join(".config/fish/config.fish"), rc).unwrap();
        let dir = scratch.0.join("s");
        write_scripts(&dir).unwrap();
        let integration = for_shell(shell, NONCE, &dir, None);

        let pair = native_pty_system()
            .openpty(PtySize { rows: 24, cols: 200, pixel_width: 0, pixel_height: 0 })
            .unwrap();
        let mut cmd = CommandBuilder::new(&bin);
        cmd.args(&integration.args);
        cmd.arg("-i");
        cmd.cwd(&home);
        cmd.env("HOME", &home);
        cmd.env("XDG_CONFIG_HOME", home.join(".config"));
        cmd.env("XDG_DATA_HOME", home.join(".local"));
        cmd.env("TERM", "xterm-256color");
        cmd.env_remove("ZDOTDIR");
        for (key, value) in &integration.env {
            cmd.env(key, value);
        }
        let mut child = pair.slave.spawn_command(cmd).unwrap();
        let mut reader = pair.master.try_clone_reader().unwrap();
        let mut writer = pair.master.take_writer().unwrap();
        let (tx, rx) = mpsc::channel();
        std::thread::spawn(move || {
            let mut buffer = [0u8; 8192];
            while let Ok(count) = reader.read(&mut buffer) {
                if count == 0 || tx.send(buffer[..count].to_vec()).is_err() {
                    break;
                }
            }
        });
        let mut out = String::new();
        let mut answered = 0;
        let mut wait_prompts = |count: usize, writer: &mut Box<dyn Write + Send>, out: &mut String| {
            let deadline = Instant::now() + Duration::from_secs(20);
            let prompt = format!("\x1b]133;A;kitsubi={NONCE}\x07");
            while out.matches(&prompt).count() < count && Instant::now() < deadline {
                if let Ok(bytes) = rx.recv_timeout(Duration::from_millis(100)) {
                    out.push_str(&String::from_utf8_lossy(&bytes));
                }
                // fish waits for the terminal to say what it is.
                let asked = out.matches("\x1b[0c").count() + out.matches("\x1b[c").count();
                while answered < asked {
                    writer.write_all(b"\x1b[?1;2c").unwrap();
                    answered += 1;
                }
            }
        };
        wait_prompts(1, &mut writer, &mut out);
        for (index, line) in lines.iter().enumerate() {
            writer.write_all(format!("{line}\r").as_bytes()).unwrap();
            wait_prompts(index + 2, &mut writer, &mut out);
        }
        let _ = child.kill();
        let _ = child.wait();
        Some(out)
    }

    fn check(shell: Shell, name: &str) {
        let lines = ["hi; false", "echo \"<$FROM_ZSHENV-$LAST>\"", "cd /", "env | grep KITSUBI; echo \"zdot=$ZDOTDIR.\""];
        let Some(out) = run(shell, name, &lines) else {
            eprintln!("{name} is not installed: skipped");
            return;
        };
        let mark = |body: &str| format!("\x1b]{body};kitsubi={NONCE}\x07");
        let started = out.find(&mark(r"633;E;hi\x3b false")).unwrap_or_else(|| panic!("{name}: {out:?}"));
        let ended = out.find(&mark("133;D;1")).unwrap_or_else(|| panic!("{name}: {out:?}"));
        // The user's alias works and its output is between the two marks.
        assert!(started < ended && out[started..ended].contains("from-alias"), "{name}: {out:?}");
        assert!(out.contains(&mark("633;P;Cwd=/")), "{name}: {out:?}");
        // Programs see neither the word nor our directory.
        assert!(out.contains("zdot=."), "{name}: {out:?}");
        assert!(!out.contains("KITSUBI_SHELL_NONCE="), "{name}: {out:?}");
        // The user's own hooks still run and see the exit code; zsh's .zshenv was read.
        match shell {
            Shell::Zsh => assert!(out.contains("<yes-1>"), "{out:?}"),
            Shell::Bash => assert!(out.contains("<-1>"), "{out:?}"),
            Shell::Fish => {}
        }
    }

    #[test]
    fn zsh_marks_its_commands() {
        check(Shell::Zsh, "zsh");
    }

    #[test]
    fn bash_marks_its_commands() {
        // PS0 came with bash 4.4; macOS ships 3.2, which keeps the plain terminal.
        if cfg!(target_os = "macos") {
            return;
        }
        check(Shell::Bash, "bash");
    }

    #[test]
    fn fish_marks_its_commands() {
        check(Shell::Fish, "fish");
    }
}
