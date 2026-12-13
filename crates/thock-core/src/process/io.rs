//! I/O dei processi figli dei motori: scrittura dello stdin, anello degli
//! ultimi byte di stderr per il banner d'errore, lettura a righe con tetto.
use std::sync::{Arc, Mutex};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStderr, ChildStdout};
use tokio::sync::Mutex as TokioMutex;

/// Hard cap on one NDJSON line from an engine. Real events are kilobytes;
/// `BufReader::lines` has no limit, so a runaway engine writing without
/// newlines would buffer the line whole and OOM the host.
pub const MAX_LINE_BYTES: usize = 16 * 1024 * 1024;
/// Stdin payload writer: engines consuming stream-json stdin get the payload,
/// then EOF (drop closes the pipe) — unless `keep_open`, where the handle is
/// returned instead so control responses can follow on the same pipe.
pub fn spawn_stdin_writer(
    child: &mut Child,
    payload: Option<String>,
    keep_open: bool,
) -> Option<Arc<TokioMutex<Option<tokio::process::ChildStdin>>>> {
    if !keep_open {
        let Some(payload) = payload else {
            return None;
        };
        if let Some(mut stdin) = child.stdin.take() {
            tokio::spawn(async move {
                let _ = stdin.write_all(payload.as_bytes()).await;
                let _ = stdin.write_all(b"\n").await;
                // drop closes stdin -> EOF
            });
        }
        return None;
    }
    let keep = Arc::new(TokioMutex::new(child.stdin.take()));
    if let Some(payload) = payload {
        let handle = Arc::clone(&keep);
        tokio::spawn(async move {
            let mut guard = handle.lock().await;
            if let Some(stdin) = guard.as_mut() {
                let _ = stdin.write_all(payload.as_bytes()).await;
                let _ = stdin.write_all(b"\n").await;
            }
        });
    }
    Some(keep)
}
/// Diagnostics ring: keeps the last 4KB for the error banner.
pub fn ring_push(buf: &Arc<Mutex<String>>, text: &str) {
    const CAP: usize = 4096;
    let mut guard = match buf.lock() {
        Ok(g) => g,
        Err(p) => p.into_inner(),
    };
    guard.push_str(text);
    if guard.len() > CAP {
        // drain panics on a non-char-boundary start — snap forward. The old
        // stderr ring could panic mid-CJK here, silently killing the
        // capture task and starving the error banner of the failure text.
        let mut keep = guard.len() - CAP;
        while !guard.is_char_boundary(keep) {
            keep += 1;
        }
        guard.drain(..keep);
    }
}
/// Stderr capture ring: keeps the last 4KB for the error banner.
pub type StderrReset = tokio::sync::mpsc::Sender<tokio::sync::oneshot::Sender<()>>;

pub fn spawn_stderr_capture(stderr: ChildStderr) -> Arc<Mutex<String>> {
    capture_stderr(stderr, None)
}

pub fn spawn_reusable_stderr_capture(
    stderr: ChildStderr,
) -> (Arc<Mutex<String>>, StderrReset) {
    let (reset, requests) = tokio::sync::mpsc::channel(1);
    (capture_stderr(stderr, Some(requests)), reset)
}

fn capture_stderr(
    stderr: ChildStderr,
    mut resets: Option<tokio::sync::mpsc::Receiver<tokio::sync::oneshot::Sender<()>>>,
) -> Arc<Mutex<String>> {
    let buf = Arc::new(Mutex::new(String::new()));
    let target = Arc::clone(&buf);
    tokio::spawn(async move {
        let mut reader = BufReader::new(stderr);
        let mut line = Vec::new();
        loop {
            tokio::select! {
                // Drain already-readable stderr before acknowledging the reset.
                biased;
                read = reader.read_until(b'\n', &mut line) => match read {
                    Ok(0) | Err(_) => break,
                    Ok(_) => {
                        ring_push(&target, &String::from_utf8_lossy(&line));
                        line.clear();
                    }
                },
                Some(ack) = async {
                    match &mut resets {
                        Some(requests) => requests.recv().await,
                        None => None,
                    }
                }, if resets.is_some() => {
                    line.clear();
                    if let Ok(mut ring) = target.lock() {
                        ring.clear();
                    }
                    let _ = ack.send(());
                }
            }
        }
    });
    buf
}

/// One line read from the engine's stdout, size-capped.
pub enum LineRead {
    /// A complete line, newline terminator stripped (may be empty).
    Line(Vec<u8>),
    /// Clean EOF.
    Eof,
    /// No newline within MAX_LINE_BYTES: the run must be torn down.
    TooLong,
}
/// Cancellation-safe replacement for `BufReader::lines().next_line()` with a
/// hard byte cap: partial bytes live in the caller-owned `line`, and the
/// only await is `fill_buf`, so a `tokio::select!` tick landing mid-line
/// consumes and drops nothing — the property the old code relied on
/// `next_line` for (a cancelled `read_line` would lose the partial bytes).
/// Resuming the buffer is the whole point: a `line.clear()` here wiped the
/// bytes a cancelled call had already consumed from the reader, so a tick
/// landing mid-line truncated that line (a long `item.completed` parsed as
/// broken JSON and was dropped). The caller hands back the same buffer every
/// call, and `mem::take` empties it on a complete line while Eof/TooLong end
/// the run, so this only ever appends.
pub async fn read_line_capped(
    reader: &mut BufReader<ChildStdout>,
    line: &mut Vec<u8>,
) -> std::io::Result<LineRead> {
    loop {
        let available = reader.fill_buf().await?;
        if available.is_empty() {
            return Ok(if line.is_empty() {
                LineRead::Eof
            } else {
                // EOF mid-line: deliver the partial line, like next_line.
                LineRead::Line(std::mem::take(line))
            });
        }
        let end = available
            .iter()
            .position(|b| *b == b'\n')
            .unwrap_or(available.len());
        if line.len() + end > MAX_LINE_BYTES {
            return Ok(LineRead::TooLong);
        }
        line.extend_from_slice(&available[..end]);
        let has_newline = end < available.len();
        // Consume the newline too when present. No await between extend and
        // consume, so cancellation cannot split the pair.
        reader.consume(end + usize::from(has_newline));
        if has_newline {
            return Ok(LineRead::Line(std::mem::take(line)));
        }
    }
}
