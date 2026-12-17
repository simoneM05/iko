//! Hosts Thock started that outlived the instance which started them.
//!
//! A normal exit ends them (window Destroyed → `kill_spawned`), and on Windows
//! a kill-on-close job ends them even when the app is killed. On Unix an
//! abrupt end (a crash, `tauri dev` restarting the backend, SIGKILL) runs no
//! Drop, so the host keeps running: `dsh web` then keeps port 3080 and the
//! next start reports the port as occupied (#73).
//!
//! Each spawn is written to `<app home>/run/<name>.json` with the identity of
//! the host and of the Thock process that started it. The next start ends the
//! recorded host only when all of these hold:
//! - the host is still the same process (same pid and start time, same boot);
//! - it still leads its own process group (it was spawned with
//!   `process_group(0)`), so the group kill reaches only its tree;
//! - the Thock process that started it is gone. A second Thock running on the
//!   same app home keeps its host.
//!
//! Nothing else is looked at: no port lookup, no process list. Where the start
//! time cannot be read (only Linux reads it today), nothing is written and
//! nothing is ended.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
struct Identity {
    pid: u32,
    /// Start time of the process, in the kernel's own unit.
    start: u64,
    /// Changes at every boot, so a pid and start time reused after a reboot
    /// never match.
    boot: String,
}

#[derive(Debug, Serialize, Deserialize)]
struct Record {
    host: Identity,
    owner: Identity,
}

fn run_dir() -> PathBuf {
    crate::paths::app_home().join("run")
}

fn record_path(dir: &Path, name: &str) -> PathBuf {
    dir.join(format!("{name}.json"))
}

/// Write down a host this process just spawned (in a group of its own).
pub fn remember(name: &str, pid: u32) {
    remember_in(&run_dir(), name, pid, std::process::id());
}

/// The recorded host was ended or has exited: drop its record.
pub fn forget(name: &str, pid: u32) {
    forget_in(&run_dir(), name, pid);
}

/// End the host recorded under `name` when the instance that started it is
/// gone. Call it only while this process tracks no host of that name: the
/// record then belongs to an earlier run. Returns whether a host was ended.
pub fn end_leftover(name: &str) -> bool {
    end_leftover_in(&run_dir(), name)
}

fn remember_in(dir: &Path, name: &str, pid: u32, owner_pid: u32) {
    let (Some(host), Some(owner)) = (identity(pid), identity(owner_pid)) else {
        return;
    };
    let Ok(content) = serde_json::to_string(&Record { host, owner }) else {
        return;
    };
    if let Err(error) = std::fs::create_dir_all(dir)
        .and_then(|()| std::fs::write(record_path(dir, name), content))
    {
        eprintln!("[process] could not record {name} host (pid {pid}): {error}");
    }
}

fn forget_in(dir: &Path, name: &str, pid: u32) {
    let path = record_path(dir, name);
    // Another spawn may have replaced the record meanwhile: keep that one.
    if read_record(&path).is_some_and(|record| record.host.pid == pid) {
        let _ = std::fs::remove_file(path);
    }
}

fn end_leftover_in(dir: &Path, name: &str) -> bool {
    let path = record_path(dir, name);
    let Some(record) = read_record(&path) else {
        let _ = std::fs::remove_file(&path);
        return false;
    };
    if identity(record.owner.pid).as_ref() == Some(&record.owner) {
        // The instance that started it is still running: its host, not ours.
        return false;
    }
    let ended = identity(record.host.pid).as_ref() == Some(&record.host) && leads_group(record.host.pid);
    if ended {
        eprintln!(
            "[process] ending {name} host left by an earlier run (pid {})",
            record.host.pid
        );
        super::kill_process_group(record.host.pid);
    }
    let _ = std::fs::remove_file(&path);
    ended
}

fn read_record(path: &Path) -> Option<Record> {
    serde_json::from_str(&std::fs::read_to_string(path).ok()?).ok()
}

#[cfg(unix)]
fn leads_group(pid: u32) -> bool {
    let Ok(pid) = i32::try_from(pid) else {
        return false;
    };
    // SAFETY: getpgid takes a plain number; no memory touched.
    pid > 1 && unsafe { libc::getpgid(pid) } == pid
}

#[cfg(not(unix))]
fn leads_group(_pid: u32) -> bool {
    false
}

#[cfg(any(target_os = "linux", target_os = "android"))]
fn identity(pid: u32) -> Option<Identity> {
    let stat = std::fs::read_to_string(format!("/proc/{pid}/stat")).ok()?;
    Some(Identity {
        pid,
        start: start_ticks(&stat)?,
        boot: std::fs::read_to_string("/proc/sys/kernel/random/boot_id")
            .ok()?
            .trim()
            .to_string(),
    })
}

#[cfg(not(any(target_os = "linux", target_os = "android")))]
fn identity(_pid: u32) -> Option<Identity> {
    None
}

/// Field 22 of `/proc/<pid>/stat`, counted after the command name, which may
/// itself hold spaces and parentheses (hence the last `)`).
#[cfg_attr(not(any(target_os = "linux", target_os = "android", test)), allow(dead_code))]
fn start_ticks(stat: &str) -> Option<u64> {
    let rest = &stat[stat.rfind(')')? + 1..];
    // After the name: field 3 (state) is index 0, so field 22 is index 19.
    rest.split_whitespace().nth(19)?.parse().ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn start_ticks_survives_odd_command_names() {
        let tail = "S 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 424242 20 21";
        assert_eq!(start_ticks(&format!("77 (dsh web) {tail}")), Some(424242));
        assert_eq!(start_ticks(&format!("77 (a) (b) c) {tail}")), Some(424242));
        assert_eq!(start_ticks("77 (cut"), None);
    }

    #[cfg(target_os = "linux")]
    mod linux {
        use super::super::*;
        use std::os::unix::process::CommandExt;
        use std::time::{Duration, Instant};

        struct TempDir(PathBuf);
        impl TempDir {
            fn new() -> Self {
                Self(std::env::temp_dir().join(format!("thock-leftover-{}", uuid::Uuid::new_v4())))
            }
            fn path(&self) -> &Path {
                &self.0
            }
        }
        impl Drop for TempDir {
            fn drop(&mut self) {
                let _ = std::fs::remove_dir_all(&self.0);
            }
        }

        fn spawn_host() -> std::process::Child {
            std::process::Command::new("sleep")
                .arg("30")
                .process_group(0)
                .spawn()
                .expect("spawn sleep")
        }

        /// A pid no live process has: a child that already exited and was reaped.
        fn dead_pid() -> u32 {
            let mut child = std::process::Command::new("true").spawn().expect("spawn true");
            let pid = child.id();
            child.wait().expect("wait true");
            pid
        }

        fn ended(child: &mut std::process::Child) -> bool {
            let deadline = Instant::now() + Duration::from_secs(5);
            while Instant::now() < deadline {
                if child.try_wait().expect("try_wait").is_some() {
                    return true;
                }
                std::thread::sleep(Duration::from_millis(20));
            }
            false
        }

        fn write_record(dir: &Path, name: &str, host: Identity, owner: Identity) {
            std::fs::create_dir_all(dir).unwrap();
            std::fs::write(record_path(dir, name), serde_json::to_string(&Record { host, owner }).unwrap()).unwrap();
        }

        #[test]
        fn ends_the_host_of_an_instance_that_is_gone() {
            let dir = TempDir::new();
            let mut host = spawn_host();
            let gone = Identity { pid: dead_pid(), start: 1, boot: "x".into() };
            write_record(dir.path(), "dsh-host", identity(host.id()).unwrap(), gone);

            assert!(end_leftover_in(dir.path(), "dsh-host"));
            assert!(ended(&mut host), "the leftover host must be ended");
            assert!(!record_path(dir.path(), "dsh-host").exists());
        }

        #[test]
        fn keeps_the_host_of_an_instance_still_running() {
            let dir = TempDir::new();
            let mut host = spawn_host();
            remember_in(dir.path(), "dsh-host", host.id(), std::process::id());

            assert!(!end_leftover_in(dir.path(), "dsh-host"));
            assert!(host.try_wait().unwrap().is_none(), "a live owner's host must survive");
            assert!(record_path(dir.path(), "dsh-host").exists());
            host.kill().unwrap();
            host.wait().unwrap();
        }

        #[test]
        fn never_ends_a_process_that_only_reuses_the_pid() {
            let dir = TempDir::new();
            let mut other = spawn_host();
            let mut stale = identity(other.id()).unwrap();
            stale.start += 1;
            let gone = Identity { pid: dead_pid(), start: 1, boot: "x".into() };
            write_record(dir.path(), "dsh-host", stale, gone);

            assert!(!end_leftover_in(dir.path(), "dsh-host"));
            assert!(other.try_wait().unwrap().is_none(), "another process on the same pid must survive");
            assert!(!record_path(dir.path(), "dsh-host").exists(), "a stale record is dropped");
            other.kill().unwrap();
            other.wait().unwrap();
        }

        #[test]
        fn never_ends_a_process_outside_its_own_group() {
            let dir = TempDir::new();
            // Same group as the test runner: a group kill would reach the runner.
            let mut child = std::process::Command::new("sleep").arg("30").spawn().unwrap();
            let gone = Identity { pid: dead_pid(), start: 1, boot: "x".into() };
            write_record(dir.path(), "dsh-host", identity(child.id()).unwrap(), gone);

            assert!(!end_leftover_in(dir.path(), "dsh-host"));
            assert!(child.try_wait().unwrap().is_none());
            child.kill().unwrap();
            child.wait().unwrap();
        }

        #[test]
        fn forget_keeps_a_newer_record() {
            let dir = TempDir::new();
            let mut host = spawn_host();
            remember_in(dir.path(), "dsh-host", host.id(), std::process::id());
            forget_in(dir.path(), "dsh-host", host.id() + 1);
            assert!(record_path(dir.path(), "dsh-host").exists());
            forget_in(dir.path(), "dsh-host", host.id());
            assert!(!record_path(dir.path(), "dsh-host").exists());
            host.kill().unwrap();
            host.wait().unwrap();
        }
    }
}
