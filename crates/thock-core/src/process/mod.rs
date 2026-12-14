//! Utilità di processo comuni a motori, MCP, git, CLI: I/O dei figli (io:
//! stdin, anello di stderr, righe con tetto), ricerca dei binari dei
//! CLI (resolve), ambiente della shell di login (shell_env), Job Object di
//! Windows (job), console nascosta e kill del gruppo di processi.
#[cfg(windows)]
pub mod job;
pub mod io;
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
#[cfg(unix)]
pub fn kill_process_group(pid: u32) {
    // SAFETY: kill with a negated pgid signals the group; no memory touched.
    unsafe { libc::kill(-(pid as i32), libc::SIGKILL) };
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
