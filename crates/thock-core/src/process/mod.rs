//! Utilità di processo comuni a motori, MCP, git, CLI: I/O dei figli (io:
//! stdin, anello di stderr, righe con tetto), ricerca dei binari dei
//! CLI (resolve), ambiente della shell di login (shell_env), PATH della shell
//! di login letto in un thread all'avvio (login_path), Job Object di
//! Windows (job), console nascosta e kill del gruppo di processi.
#[cfg(windows)]
pub mod job;
pub mod appimage;
pub mod leftover;
pub mod io;
pub mod login_path;
pub mod resolve;
pub mod shell_env;

pub use resolve::command_for_binary;

/// Windows pops a visible console window for every console-subsystem child a
/// GUI process spawns (engine CLIs are node/.cmd shims, so every probe and
/// run flashes one). Suppress it — the child's stdio is piped, the console
/// would be useless anyway.
#[cfg(windows)]
pub fn hide_console(command: &mut tokio::process::Command) {
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    command.creation_flags(CREATE_NO_WINDOW);
}

/// SIGKILL the child's whole process group (spawn used `process_group(0)`,
/// so pgid == pid). Grandchildren holding the stdout pipe die too, which is
/// what lets the reader task observe EOF and drain the registry.
///
/// CLIs start background commands in groups of their own (Claude Code does),
/// and those outlive the group: the child's descendants are ended too. Only
/// its own tree is looked at, never the system's process list. A command that
/// detached itself completely (`nohup … &`) is no longer in that tree.
#[cfg(unix)]
pub fn kill_process_group(pid: u32) {
    let pid = pid as i32;
    // SAFETY: getpgid and kill take plain numbers; no memory touched.
    unsafe {
        // Read first: once the parent is dead they belong to init. The check
        // keeps a reused pid, which leads no group, from being walked.
        let descendants = if libc::getpgid(pid) == pid { descendants(pid) } else { Vec::new() };
        libc::kill(-pid, libc::SIGKILL);
        for child in descendants {
            libc::kill(child, libc::SIGKILL);
        }
    }
}

#[cfg(unix)]
fn descendants(pid: i32) -> Vec<i32> {
    let mut found = Vec::new();
    let mut next = vec![pid];
    while let Some(parent) = next.pop() {
        for child in children(parent) {
            // Bounded, and safe against a pid that shows up twice.
            if child > 1 && child != pid && !found.contains(&child) && found.len() < 1024 {
                found.push(child);
                next.push(child);
            }
        }
    }
    found
}

#[cfg(any(target_os = "linux", target_os = "android"))]
fn children(pid: i32) -> Vec<i32> {
    let Ok(threads) = std::fs::read_dir(format!("/proc/{pid}/task")) else {
        return Vec::new();
    };
    threads
        .flatten()
        .filter_map(|thread| std::fs::read_to_string(thread.path().join("children")).ok())
        .flat_map(|list| list.split_whitespace().filter_map(|pid| pid.parse().ok()).collect::<Vec<_>>())
        .collect()
}

#[cfg(target_os = "macos")]
fn children(pid: i32) -> Vec<i32> {
    let mut pids = [0i32; 256];
    let size = std::mem::size_of_val(&pids) as i32;
    // SAFETY: the buffer is ours and its size in bytes is passed along.
    unsafe { libc::proc_listchildpids(pid, pids.as_mut_ptr().cast(), size) };
    // Unused slots stay 0, whatever unit the call counts in.
    pids.into_iter().filter(|pid| *pid > 0).collect()
}

#[cfg(all(unix, not(any(target_os = "linux", target_os = "android", target_os = "macos"))))]
fn children(_pid: i32) -> Vec<i32> {
    Vec::new()
}

/// Windows has no process groups; npm CLIs spawn as `cmd /c x.cmd`, so the
/// real CLI (node/bun) is a grandchild. `taskkill /T /F` walks the tree from
/// the wrapper down.
///
/// This MUST complete before the caller terminates the direct child. It used
/// to be fire-and-forget, and `kill_entry`'s `start_kill()` killed the
/// wrapper first: by the time taskkill ran, its target pid was gone, the
/// tree walk found nothing, and the real CLI kept streaming as an orphan
/// (dangling ppid) long after the user pressed Stop. Waiting here is what
/// makes the stop button actually stop the engine.
#[cfg(not(unix))]
pub fn kill_process_group(pid: u32) {
    let mut command = std::process::Command::new("taskkill");
    command
        .args(["/PID", &pid.to_string(), "/T", "/F"])
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    let Ok(mut killer) = command.spawn() else {
        return;
    };
    // Bounded: app teardown sweeps every child, and a wedged taskkill must
    // not hang the exit path. Normal completion is tens of milliseconds.
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(3);
    loop {
        match killer.try_wait() {
            Ok(Some(_)) | Err(_) => return,
            Ok(None) => {
                if std::time::Instant::now() >= deadline {
                    return;
                }
                std::thread::sleep(std::time::Duration::from_millis(10));
            }
        }
    }
}

/// Runtime tokio in cui avviare i processi figli dal codice sincrono.
/// Nell'app (feature `tauri`) è quello globale di Tauri, come prima; senza
/// Tauri (test dei singoli crate) è quello corrente o, se manca, uno interno
/// a un thread, tenuto vivo per tutta la durata del processo.
pub fn runtime_handle() -> tokio::runtime::Handle {
    #[cfg(feature = "tauri")]
    {
        tauri::async_runtime::handle().inner().clone()
    }
    #[cfg(not(feature = "tauri"))]
    {
        use std::sync::OnceLock;
        static FALLBACK: OnceLock<tokio::runtime::Handle> = OnceLock::new();
        tokio::runtime::Handle::try_current().unwrap_or_else(|_| {
            FALLBACK
                .get_or_init(|| {
                    let rt = tokio::runtime::Builder::new_current_thread()
                        .enable_all()
                        .build()
                        .expect("tokio runtime for child processes");
                    let handle = rt.handle().clone();
                    std::thread::Builder::new()
                        .name("thock-core-rt".into())
                        .spawn(move || rt.block_on(std::future::pending::<()>()))
                        .expect("spawn runtime thread");
                    handle
                })
                .clone()
        })
    }
}

#[cfg(all(test, target_os = "linux"))]
mod tests {
    use std::os::unix::process::CommandExt;

    /// A background command in a session of its own, like Claude Code's.
    #[test]
    fn killing_the_group_also_ends_descendants_in_other_groups() {
        let mut child = std::process::Command::new("sh")
            .args(["-c", "sh -c 'setsid sleep 300 & wait' & wait"])
            .process_group(0)
            .spawn()
            .unwrap();
        let pid = child.id() as i32;
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
        let sleeping = loop {
            // SAFETY: getpgid only reads the group of the test's own children.
            let other = super::descendants(pid).into_iter()
                .find(|pid| unsafe { libc::getpgid(*pid) } == *pid);
            if let Some(other) = other {
                break other;
            }
            assert!(std::time::Instant::now() < deadline, "no background command");
            std::thread::sleep(std::time::Duration::from_millis(10));
        };
        super::kill_process_group(pid as u32);
        child.wait().unwrap();
        while std::fs::read_to_string(format!("/proc/{sleeping}/stat"))
            .is_ok_and(|stat| !stat.contains(") Z "))
        {
            assert!(std::time::Instant::now() < deadline, "background command survived");
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
    }
}
