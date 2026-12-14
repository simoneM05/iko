//! LAN web access: serves the built frontend over HTTP and bridges the full
//! Tauri command/event surface over a token-authenticated WebSocket, so the
//! same UI can run in a phone browser against the desktop backend.
//!
//! Security model: the bridge exposes terminal shells and file read/write, so
//! the persisted token must be available before it starts; the WS handshake
//! and the /file route reject anything without it. The token rides in the URL
//! (?token=…) because <img> tags cannot set auth headers.

use std::path::Path;
use std::sync::Arc;

use parking_lot::Mutex;

use axum::extract::ws::{Message, WebSocket};
use axum::extract::{Query, State as AxumState, WebSocketUpgrade};
use axum::http::{header, StatusCode, Uri};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::Router;
use futures_util::{SinkExt, StreamExt};
use serde::Deserialize;
use serde_json::{json, Value};
use tauri::Manager;
use tokio::sync::{broadcast, mpsc, oneshot, watch};
use uuid::Uuid;

use crate::event_sink::{BroadcastEmit, Emit};

/// Turns a bridged invoke into the matching desktop command. The table lives
/// in the app (web/dispatch.rs), which can reach every domain crate.
pub type DispatchFn = fn(
    tauri::AppHandle,
    String,
    Value,
) -> std::pin::Pin<Box<dyn std::future::Future<Output = Result<Value, String>> + Send>>;

static DISPATCH: std::sync::OnceLock<DispatchFn> = std::sync::OnceLock::new();

/// To call at startup, before the bridge can start. Later calls are ignored.
pub fn install_dispatch(dispatch: DispatchFn) {
    let _ = DISPATCH.set(dispatch);
}

async fn dispatch(app: &tauri::AppHandle, cmd: &str, raw: Value) -> Result<Value, String> {
    match DISPATCH.get() {
        Some(dispatch) => dispatch(app.clone(), cmd.to_string(), raw).await,
        None => Err(format!("unknown command: {cmd}")),
    }
}

/// Managed by the app as its own Tauri state; holds the running server, if any.
#[derive(Default)]
pub struct WebAccessState {
    inner: Mutex<Option<Running>>,
    transition: tokio::sync::Mutex<()>,
}

impl WebAccessState {
    pub(crate) async fn lock_transition(&self) -> WebAccessTransition<'_> {
        WebAccessTransition {
            _guard: self.transition.lock().await,
        }
    }
}

pub(crate) struct WebAccessTransition<'a> {
    _guard: tokio::sync::MutexGuard<'a, ()>,
}

impl WebAccessTransition<'_> {
    pub(crate) async fn ensure(&self, app: tauri::AppHandle) -> Result<WebAccessInfo, String> {
        ensure_web_access_locked(app).await
    }
}

struct Running {
    info: WebAccessInfo,
    emit_id: u64,
    shutdown: Option<oneshot::Sender<()>>,
    stop_watch: watch::Sender<bool>,
}

#[derive(serde::Serialize, serde::Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LanIpEntry {
    pub ip: String,
    pub label: String,
    pub interface_name: Option<String>,
}

#[derive(serde::Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct WebAccessInfo {
    pub url: String,
    pub port: u16,
    pub token: String,
    pub lan_ip: String,
    pub available_ips: Vec<LanIpEntry>,
}

#[tauri::command]
pub async fn web_access_start(app: tauri::AppHandle) -> Result<WebAccessInfo, String> {
    let state = app.state::<WebAccessState>();
    let transition = state.lock_transition().await;
    transition.ensure(app.clone()).await
}

/// Token creation and rotation share the same locked read-modify-write as
/// other dedicated settings commands. A rejected write must not publish a
/// transient credential; a committed warning must not discard a durable one.
fn web_access_settings(rotate_token: bool) -> Result<(crate::settings::AppSettings, bool), String> {
    let _guard = crate::settings::settings_write_lock();
    let mut settings = crate::settings::read_settings()?;
    if !rotate_token
        && settings.web_access_token.as_ref().is_some_and(|token| !token.trim().is_empty())
    {
        return Ok((settings, false));
    }
    settings.web_access_token = Some(format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple()));
    if let Some(warning) = crate::settings::persist_settings_committed(&mut settings)? {
        eprintln!("[web] token committed with warning: {warning}");
    }
    Ok((settings, true))
}

/// Ensure the bridge exists; an already running bridge is reused as is.
async fn ensure_web_access_locked(app: tauri::AppHandle) -> Result<WebAccessInfo, String> {
    let state = app.state::<WebAccessState>();
    let emitters = app.state::<Arc<BroadcastEmit>>();
    if let Some(running) = state.inner.lock().as_ref() {
        return Ok(running.info.clone());
    }

    let (mut settings, token_changed) = web_access_settings(false)?;
    if token_changed {
        crate::settings::announce_settings(&app);
    }
    let token = settings.web_access_token.take().expect("persisted web access token");

    // Lagging receivers drop events rather than back-pressuring the app.
    let (events_tx, _) = broadcast::channel::<String>(512);
    let emit_id = emitters.add(Arc::new(WsEmit {
        tx: events_tx.clone(),
    }));
    let (stop_watch, _) = watch::channel(false);
    let (shutdown_tx, shutdown_rx) = oneshot::channel::<()>();

    let bind_port = settings.web_access_port.unwrap_or(0);
    let listener = tokio::net::TcpListener::bind((std::net::Ipv4Addr::UNSPECIFIED, bind_port))
        .await
        .map_err(|e| {
            if bind_port > 0 {
                format!("Could not bind port {bind_port} (already in use or not permitted): {e}")
            } else {
                format!("bind: {e}")
            }
        })?;
    let port = listener
        .local_addr()
        .map_err(|e| format!("local_addr: {e}"))?
        .port();

    let ctx = WebCtx {
        app: app.clone(),
        token: token.clone().into(),
        events: events_tx,
        stop: stop_watch.subscribe(),
    };
    let router = build_router(ctx);
    tokio::spawn(async move {
        let _ = axum::serve(listener, router)
            .with_graceful_shutdown(async {
                let _ = shutdown_rx.await;
            })
            .await;
    });

    let available_ips = available_lan_ips();
    let lan_ip = lan_ip().unwrap_or_else(|| {
        available_ips
            .first()
            .map(|e| e.ip.clone())
            .unwrap_or_else(|| "127.0.0.1".to_string())
    });
    let info = WebAccessInfo {
        url: format!("http://{lan_ip}:{port}/?token={token}"),
        port,
        token,
        lan_ip,
        available_ips,
    };
    let mut candidate = Some(Running {
        info: info.clone(),
        emit_id,
        shutdown: Some(shutdown_tx),
        stop_watch,
    });
    let existing = {
        let mut guard = state.inner.lock();
        if let Some(running) = guard.as_ref() {
            Some(running.info.clone())
        } else {
            *guard = candidate.take();
            None
        }
    };
    if let Some(existing) = existing {
        stop_running(&emitters, candidate.expect("unpublished bridge candidate"));
        Ok(existing)
    } else {
        Ok(info)
    }
}

fn stop_running(emitters: &BroadcastEmit, mut running: Running) {
    // Close live sockets first (watch), then stop accepting (oneshot).
    let _ = running.stop_watch.send(true);
    if let Some(shutdown) = running.shutdown.take() {
        let _ = shutdown.send(());
    }
    emitters.remove(running.emit_id);
}

#[tauri::command]
pub async fn web_access_stop(app: tauri::AppHandle) -> Result<(), String> {
    let state = app.state::<WebAccessState>();
    let _transition = state.lock_transition().await;
    if let Some(running) = state.inner.lock().take() {
        stop_running(&app.state::<Arc<BroadcastEmit>>(), running);
    }
    Ok(())
}

#[tauri::command]
pub fn web_access_status(app: tauri::AppHandle) -> Option<WebAccessInfo> {
    let state = app.state::<WebAccessState>();
    let guard = state.inner.lock();
    guard.as_ref().map(|running| {
        let mut info = running.info.clone();
        info.available_ips = available_lan_ips();
        info
    })
}

#[tauri::command]
pub fn web_access_available_ips() -> Vec<LanIpEntry> {
    available_lan_ips()
}

#[tauri::command(async)]
pub fn web_access_rotate_token(app: tauri::AppHandle) -> Result<String, String> {
    let (settings, _) = web_access_settings(true)?;
    crate::settings::announce_settings(&app);
    Ok(settings.web_access_token.expect("persisted web access token"))
}

// ==================== Server ====================

#[derive(Clone)]
struct WebCtx {
    app: tauri::AppHandle,
    token: Arc<str>,
    events: broadcast::Sender<String>,
    stop: watch::Receiver<bool>,
}

fn build_router(ctx: WebCtx) -> Router {
    Router::new()
        .route("/ws", get(ws_handler))
        .route("/file", get(file_handler))
        .fallback(get(static_handler))
        .with_state(ctx)
}

/// Pushes the sink event stream into the broadcast channel as WS frames.
struct WsEmit {
    tx: broadcast::Sender<String>,
}

impl Emit for WsEmit {
    fn emit_json(&self, name: &str, raw_json: &str) {
        let Ok(name) = serde_json::to_string(name) else {
            return;
        };
        let _ = self.tx.send(format!(
            "{{\"type\":\"event\",\"name\":{name},\"payload\":{raw_json}}}"
        ));
    }
}

#[derive(Deserialize)]
struct TokenQuery {
    /// Optional so a missing token gets the same 403 as a wrong one, instead
    /// of a 400 from the extractor.
    #[serde(default)]
    token: Option<String>,
}

async fn ws_handler(
    AxumState(ctx): AxumState<WebCtx>,
    Query(q): Query<TokenQuery>,
    ws: WebSocketUpgrade,
) -> Response {
    if q.token.as_deref().unwrap_or_default() != &*ctx.token {
        return StatusCode::FORBIDDEN.into_response();
    }
    ws.on_upgrade(move |socket| handle_socket(ctx, socket))
}

#[derive(Deserialize)]
struct InvokeReq {
    #[serde(rename = "type")]
    kind: String,
    id: Value,
    cmd: String,
    #[serde(default)]
    args: Value,
}

async fn handle_socket(ctx: WebCtx, socket: WebSocket) {
    let (mut ws_tx, mut ws_rx) = socket.split();
    let hello = json!({"type": "hello", "version": env!("CARGO_PKG_VERSION")}).to_string();
    if ws_tx.send(Message::Text(hello.into())).await.is_err() {
        return;
    }

    // Outbound: invoke responses (mpsc) + broadcast events, merged.
    let (out_tx, mut out_rx) = mpsc::channel::<String>(256);
    let mut events_rx = ctx.events.subscribe();
    let mut stop_writer = ctx.stop.clone();
    tokio::spawn(async move {
        loop {
            tokio::select! {
                msg = out_rx.recv() => match msg {
                    Some(m) => if ws_tx.send(Message::Text(m.into())).await.is_err() { break },
                    None => break,
                },
                ev = events_rx.recv() => match ev {
                    Ok(m) => if ws_tx.send(Message::Text(m.into())).await.is_err() { break },
                    Err(broadcast::error::RecvError::Lagged(_)) => continue,
                    Err(broadcast::error::RecvError::Closed) => break,
                },
                _ = stop_writer.changed() => break,
            }
        }
    });

    // Inbound: each invoke runs in its own task — long-running commands
    // (send_message) must not stall the read loop or other requests.
    let mut stop_reader = ctx.stop.clone();
    loop {
        tokio::select! {
            msg = ws_rx.next() => {
                match msg {
                    Some(Ok(Message::Text(text))) => {
                        let Ok(req) = serde_json::from_str::<InvokeReq>(&text) else { continue };
                        if req.kind != "invoke" { continue; }
                        let app = ctx.app.clone();
                        let out = out_tx.clone();
                        tokio::spawn(async move {
                            let frame = match dispatch(&app, &req.cmd, req.args).await {
                                Ok(payload) => json!({"type": "response", "id": req.id, "ok": true, "payload": payload}),
                                Err(error) => json!({"type": "response", "id": req.id, "ok": false, "error": error}),
                            };
                            let _ = out.send(frame.to_string()).await;
                        });
                    }
                    // Ping/pong handled by tungstenite; ignore the rest.
                    Some(Ok(_)) => {}
                    Some(Err(_)) | None => break,
                }
            }
            _ = stop_reader.changed() => break,
        }
    }
}

// ==================== Static frontend ====================

/// Static files resolve through Tauri's own embedded frontendDist (the same
/// bytes the webview loads), so dist/ is not duplicated in the binary by a
/// second embed. Dev builds fall back to reading dist/ from disk inside
/// Tauri, keeping the embedded copy from going stale across `pnpm build` runs.
fn load_static(app: &tauri::AppHandle, rel: &str) -> Option<(Vec<u8>, String)> {
    if rel.split('/').any(|seg| seg == "..") {
        return None;
    }
    let asset = app.asset_resolver().get(rel.to_string())?;
    Some((asset.bytes, asset.mime_type))
}

async fn static_handler(AxumState(ctx): AxumState<WebCtx>, uri: Uri) -> Response {
    let rel = uri.path().trim_start_matches('/');
    let rel = if rel.is_empty() { "index.html" } else { rel };
    // SPA fallback: unknown paths still get the app shell.
    match load_static(&ctx.app, rel).or_else(|| load_static(&ctx.app, "index.html")) {
        Some((bytes, mime)) => ([(header::CONTENT_TYPE, mime)], bytes).into_response(),
        None => (
            StatusCode::SERVICE_UNAVAILABLE,
            "frontend not built — run `pnpm build` first",
        )
            .into_response(),
    }
}

pub(crate) fn content_type(path: &str) -> &'static str {
    let ext = path.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    match ext.as_str() {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" | "map" => "application/json",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "svg" => "image/svg+xml",
        "webp" => "image/webp",
        "avif" => "image/avif",
        "ico" => "image/x-icon",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        "ttf" => "font/ttf",
        "pdf" => "application/pdf",
        "txt" | "md" => "text/plain; charset=utf-8",
        "wasm" => "application/wasm",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "ogg" => "audio/ogg",
        "m4a" => "audio/mp4",
        "mp4" => "video/mp4",
        "webm" => "video/webm",
        _ => "application/octet-stream",
    }
}

// ==================== /file (mirrors the Tauri asset protocol scope) ====================

#[derive(Deserialize)]
struct FileQuery {
    path: String,
    /// Optional for the same reason as `TokenQuery`.
    #[serde(default)]
    token: Option<String>,
}

async fn file_handler(
    AxumState(ctx): AxumState<WebCtx>,
    Query(q): Query<FileQuery>,
) -> Response {
    if q.token.as_deref().unwrap_or_default() != &*ctx.token {
        return StatusCode::FORBIDDEN.into_response();
    }
    match read_scoped_file(Path::new(&q.path)) {
        Some((bytes, mime)) => ([(header::CONTENT_TYPE, mime)], bytes).into_response(),
        None => StatusCode::NOT_FOUND.into_response(),
    }
}

/// Same scope as tauri.conf.json's assetProtocol: everything under $HOME
/// except the credential/app-data dirs. Canonicalized first so symlinks and
/// `..` cannot escape.
fn read_scoped_file(path: &Path) -> Option<(Vec<u8>, &'static str)> {
    const MAX_BYTES: u64 = 64 * 1024 * 1024;
    let canon = dunce::canonicalize(path).ok()?;
    if !canon.is_file() {
        return None;
    }
    let home = dirs::home_dir()?;
    if !canon.starts_with(&home) {
        return None;
    }
    // Portable mode can move the app home away from ~/.thock, and the
    // static deny list below (mirroring tauri.conf.json's assetProtocol
    // scope) only knows that one name — refuse the resolved app_home() too
    // so plugins.json, provider API keys, and session history never leak.
    if canon.starts_with(crate::paths::app_home()) {
        return None;
    }
    for denied in [".ssh", ".aws", ".gnupg", ".thock"] {
        if canon.starts_with(home.join(denied)) {
            return None;
        }
    }
    if std::fs::metadata(&canon).ok()?.len() > MAX_BYTES {
        return None;
    }
    let bytes = std::fs::read(&canon).ok()?;
    let mime = content_type(&canon.to_string_lossy());
    Some((bytes, mime))
}

// ==================== Misc ====================

/// Best-effort LAN address for the QR/URL. Interface enumeration prefers
/// RFC1918 addresses: a phone on the same Wi-Fi can always reach those, while
/// full-tunnel VPNs (ClashX enhanced mode's 198.18.0.0/15, utun CGNAT) would
/// otherwise win the default-route heuristic below.
fn lan_ip() -> Option<String> {
    let ips = interface_ips();
    let pick = ips
        .iter()
        .find(|ip| ip.is_private())
        .or_else(|| {
            ips.iter()
                .find(|ip| !ip.is_loopback() && !ip.is_link_local() && !is_benchmark_range(ip))
        })
        .copied();
    if let Some(ip) = pick {
        return Some(ip.to_string());
    }
    // Fallback: a UDP "connect" picks the outbound interface without sending
    // a single packet.
    let socket = std::net::UdpSocket::bind((std::net::Ipv4Addr::UNSPECIFIED, 0)).ok()?;
    socket
        .connect((std::net::Ipv4Addr::new(192, 0, 2, 1), 80))
        .ok()?;
    let ip = socket.local_addr().ok()?.ip();
    if ip.is_loopback() {
        None
    } else {
        Some(ip.to_string())
    }
}

/// 198.18.0.0/15 — reserved for benchmarks, hijacked by VPN fake interfaces.
fn is_benchmark_range(ip: &std::net::Ipv4Addr) -> bool {
    let o = ip.octets();
    o[0] == 198 && (o[1] & 0xFE) == 18
}

#[cfg(unix)]
fn native_interface_ips() -> Vec<(std::net::Ipv4Addr, String)> {
    use std::net::Ipv4Addr;
    let mut out = Vec::new();
    let mut addrs: *mut libc::ifaddrs = std::ptr::null_mut();
    unsafe {
        if libc::getifaddrs(&mut addrs) != 0 || addrs.is_null() {
            return out;
        }
        let mut cur = addrs;
        while !cur.is_null() {
            let ifa = &*cur;
            let sa = ifa.ifa_addr;
            if !sa.is_null() && (*sa).sa_family == libc::AF_INET as libc::sa_family_t {
                let sin = sa as *const libc::sockaddr_in;
                let ip = Ipv4Addr::from(u32::from_be((*sin).sin_addr.s_addr));
                let name = if !ifa.ifa_name.is_null() {
                    std::ffi::CStr::from_ptr(ifa.ifa_name)
                        .to_string_lossy()
                        .to_string()
                } else {
                    String::new()
                };
                out.push((ip, name));
            }
            cur = ifa.ifa_next;
        }
        libc::freeifaddrs(addrs);
    }
    out
}

#[cfg(windows)]
fn native_interface_ips() -> Vec<(std::net::Ipv4Addr, String)> {
    use windows::Win32::Foundation::{ERROR_BUFFER_OVERFLOW, ERROR_SUCCESS};
    use windows::Win32::NetworkManagement::IpHelper::{
        GetAdaptersAddresses, GAA_FLAG_SKIP_ANYCAST, GAA_FLAG_SKIP_DNS_SERVER,
        GAA_FLAG_SKIP_MULTICAST, IP_ADAPTER_ADDRESSES_LH,
    };
    use windows::Win32::Networking::WinSock::{AF_INET, AF_UNSPEC, SOCKADDR_IN};

    let mut out = Vec::new();
    let mut size: u32 = 16384;
    let mut buf: Vec<u8> = vec![0u8; size as usize];

    // The buffer can grow between calls; retry with the reported size, and
    // only parse the buffer once a call actually succeeded — otherwise the
    // tail of a stale buffer would surface as phantom adapters.
    let mut succeeded = false;
    for _ in 0..3 {
        let ret = unsafe {
            GetAdaptersAddresses(
                AF_UNSPEC.0 as u32,
                GAA_FLAG_SKIP_ANYCAST | GAA_FLAG_SKIP_MULTICAST | GAA_FLAG_SKIP_DNS_SERVER,
                None,
                Some(buf.as_mut_ptr() as *mut IP_ADAPTER_ADDRESSES_LH),
                &mut size,
            )
        };
        if ret == ERROR_SUCCESS.0 {
            succeeded = true;
            break;
        } else if ret == ERROR_BUFFER_OVERFLOW.0 {
            buf.resize(size as usize, 0);
        } else {
            return out;
        }
    }
    if !succeeded {
        return out;
    }

    let mut cur = buf.as_ptr() as *const IP_ADAPTER_ADDRESSES_LH;
    while !cur.is_null() {
        let adapter = unsafe { &*cur };
        let name = unsafe { adapter.FriendlyName.to_string().unwrap_or_default() };
        let mut unicast = adapter.FirstUnicastAddress;
        while !unicast.is_null() {
            let u = unsafe { &*unicast };
            if let Some(sockaddr_ptr) = std::ptr::NonNull::new(u.Address.lpSockaddr) {
                let family = unsafe { sockaddr_ptr.as_ref().sa_family };
                if family == AF_INET {
                    let sin = unsafe { sockaddr_ptr.cast::<SOCKADDR_IN>().as_ref() };
                    let addr_u32 = unsafe { sin.sin_addr.S_un.S_addr };
                    let ip = std::net::Ipv4Addr::from(addr_u32.to_ne_bytes());
                    out.push((ip, name.clone()));
                }
            }
            unicast = u.Next;
        }
        cur = adapter.Next;
    }
    out
}

#[cfg(not(any(unix, windows)))]
fn native_interface_ips() -> Vec<(std::net::Ipv4Addr, String)> {
    Vec::new()
}

fn interface_ips() -> Vec<std::net::Ipv4Addr> {
    let mut out: Vec<std::net::Ipv4Addr> = native_interface_ips().into_iter().map(|(ip, _)| ip).collect();
    if out.is_empty() {
        let networks = sysinfo::Networks::new_with_refreshed_list();
        for (_name, data) in &networks {
            for ip_net in data.ip_networks() {
                if let std::net::IpAddr::V4(ipv4) = ip_net.addr {
                    out.push(ipv4);
                }
            }
        }
    }
    out
}

fn is_tailscale(ip: &std::net::Ipv4Addr, iface: Option<&str>) -> bool {
    let o = ip.octets();
    let is_cgnat = o[0] == 100 && (o[1] & 0xC0) == 64; // 100.64.0.0/10
    let is_named = iface.is_some_and(|name| name.to_lowercase().contains("tailscale"));
    is_cgnat || is_named
}

fn format_ip_label(ip: &std::net::Ipv4Addr, iface: Option<&str>) -> String {
    let ip_str = ip.to_string();
    if ip.is_loopback() {
        return format!("{ip_str} (Localhost)");
    }
    if is_tailscale(ip, iface) {
        if let Some(name) = iface {
            if name.to_lowercase().contains("tailscale") {
                return format!("{ip_str} ({name})");
            }
        }
        // Matched on the 100.64.0.0/10 CGNAT range alone: ISPs also use it
        // for carrier-grade NAT, so don't claim the adapter is Tailscale.
        return format!("{ip_str} (CGNAT)");
    }
    if let Some(name) = iface {
        let trimmed = name.trim();
        if !trimmed.is_empty() {
            return format!("{ip_str} ({trimmed})");
        }
    }
    ip_str
}

pub fn available_lan_ips() -> Vec<LanIpEntry> {
    let mut entries = Vec::new();
    let mut seen = std::collections::HashSet::new();

    for (ipv4, interface_name) in native_interface_ips() {
        if ipv4.is_unspecified() || ipv4.is_link_local() || is_benchmark_range(&ipv4) {
            continue;
        }
        let ip_str = ipv4.to_string();
        if seen.insert(ip_str.clone()) {
            let label = format_ip_label(&ipv4, Some(&interface_name));
            entries.push(LanIpEntry {
                ip: ip_str,
                label,
                interface_name: if interface_name.is_empty() {
                    None
                } else {
                    Some(interface_name)
                },
            });
        }
    }

    let networks = sysinfo::Networks::new_with_refreshed_list();
    for (interface_name, data) in &networks {
        for ip_net in data.ip_networks() {
            if let std::net::IpAddr::V4(ipv4) = ip_net.addr {
                if ipv4.is_unspecified() || ipv4.is_link_local() || is_benchmark_range(&ipv4) {
                    continue;
                }
                let ip_str = ipv4.to_string();
                if seen.insert(ip_str.clone()) {
                    let label = format_ip_label(&ipv4, Some(interface_name));
                    entries.push(LanIpEntry {
                        ip: ip_str,
                        label,
                        interface_name: Some(interface_name.clone()),
                    });
                }
            }
        }
    }

    if let Some(primary) = lan_ip() {
        if seen.insert(primary.clone()) {
            let label = if let Ok(parsed) = primary.parse::<std::net::Ipv4Addr>() {
                format_ip_label(&parsed, None)
            } else {
                primary.clone()
            };
            entries.push(LanIpEntry {
                ip: primary,
                label,
                interface_name: None,
            });
        }
    }

    let loopback = "127.0.0.1".to_string();
    if seen.insert(loopback.clone()) {
        entries.push(LanIpEntry {
            ip: loopback,
            label: "127.0.0.1 (Localhost)".to_string(),
            interface_name: Some("Loopback".to_string()),
        });
    }

    entries.sort_by(|a, b| {
        let score = |e: &LanIpEntry| -> i32 {
            if let Ok(ip) = e.ip.parse::<std::net::Ipv4Addr>() {
                if is_tailscale(&ip, e.interface_name.as_deref()) {
                    return 0;
                }
                if ip.is_private() {
                    return 1;
                }
                if ip.is_loopback() {
                    return 3;
                }
                2
            } else {
                2
            }
        };
        score(a).cmp(&score(b)).then_with(|| a.ip.cmp(&b.ip))
    });

    entries
}

#[cfg(test)]
mod tests {
    use super::*;

    struct SettingsHome {
        dir: std::path::PathBuf,
        previous: Option<std::ffi::OsString>,
        _guard: parking_lot::MutexGuard<'static, ()>,
    }

    impl SettingsHome {
        fn new() -> Self {
            let guard = crate::paths::HOME_ENV_LOCK.lock();
            let dir = std::env::temp_dir().join(format!("thock-web-token-{}", Uuid::new_v4()));
            std::fs::create_dir_all(dir.join(".thock")).unwrap();
            let previous = std::env::var_os("HOME");
            std::env::set_var("HOME", &dir);
            Self { dir, previous, _guard: guard }
        }

        fn settings_path(&self) -> std::path::PathBuf {
            self.dir.join(".thock/settings.json")
        }
    }

    impl Drop for SettingsHome {
        fn drop(&mut self) {
            match &self.previous {
                Some(value) => std::env::set_var("HOME", value),
                None => std::env::remove_var("HOME"),
            }
            let _ = std::fs::remove_dir_all(&self.dir);
        }
    }

    #[test]
    fn token_initialization_leaves_unreadable_settings_untouched() {
        let home = SettingsHome::new();
        let damaged = r#"{"theme":"dark","webAccessToken":"#;
        std::fs::write(home.settings_path(), damaged).unwrap();

        assert!(web_access_settings(false).is_err());
        assert_eq!(std::fs::read_to_string(home.settings_path()).unwrap(), damaged);
    }

    #[test]
    fn token_initialization_and_rotation_preserve_other_settings() {
        let home = SettingsHome::new();
        std::fs::write(home.settings_path(), r#"{"theme":"dark","customExtra":{"keep":true}}"#).unwrap();

        let (first, changed) = web_access_settings(false).unwrap();
        assert!(changed);
        let first_token = first.web_access_token.unwrap();
        let persisted = std::fs::read_to_string(home.settings_path()).unwrap();
        let (reused, changed) = web_access_settings(false).unwrap();
        assert!(!changed);
        assert_eq!(reused.web_access_token.as_ref(), Some(&first_token));
        assert_eq!(std::fs::read_to_string(home.settings_path()).unwrap(), persisted);

        let (rotated, changed) = web_access_settings(true).unwrap();
        assert!(changed);
        assert_ne!(rotated.web_access_token.as_ref(), Some(&first_token));
        let saved: Value = serde_json::from_str(&std::fs::read_to_string(home.settings_path()).unwrap()).unwrap();
        assert_eq!(saved["webAccessToken"].as_str(), rotated.web_access_token.as_deref());
        assert_eq!(saved["theme"], "dark");
        assert_eq!(saved["customExtra"]["keep"], true);
    }

    #[test]
    fn token_initialization_propagates_precommit_failure() {
        let home = SettingsHome::new();
        let invalid = r#"{"theme":"dark","ompOpenaiServiceTier":"invalid"}"#;
        std::fs::write(home.settings_path(), invalid).unwrap();

        assert!(web_access_settings(false).is_err());
        assert_eq!(std::fs::read_to_string(home.settings_path()).unwrap(), invalid);
    }

    #[cfg(windows)]
    #[test]
    fn token_initialization_propagates_file_write_failure() {
        use std::os::windows::fs::OpenOptionsExt;
        let home = SettingsHome::new();
        let original = r#"{"theme":"dark"}"#;
        std::fs::write(home.settings_path(), original).unwrap();
        // Permit reads but deny replacement of the destination file.
        let _file = std::fs::OpenOptions::new().read(true).share_mode(1)
            .open(home.settings_path()).unwrap();

        assert!(web_access_settings(false).is_err());
        assert_eq!(std::fs::read_to_string(home.settings_path()).unwrap(), original);
    }

    #[test]
    fn token_initialization_keeps_a_committed_token_despite_apply_warnings() {
        let home = SettingsHome::new();
        std::fs::write(home.settings_path(), r#"{"claudeBin":"/missing/thock-test-binary"}"#).unwrap();

        let (settings, changed) = web_access_settings(false).unwrap();
        assert!(changed);
        assert_eq!(crate::settings::read_settings().unwrap().web_access_token, settings.web_access_token);
    }

    #[test]
    fn tailscale_detection_identifies_cgnat_and_named_interfaces() {
        let ts_ip: std::net::Ipv4Addr = "100.101.102.103".parse().unwrap();
        let normal_ip: std::net::Ipv4Addr = "192.168.1.10".parse().unwrap();
        let loopback_ip: std::net::Ipv4Addr = "127.0.0.1".parse().unwrap();

        assert!(is_tailscale(&ts_ip, None));
        assert!(is_tailscale(&normal_ip, Some("Tailscale")));
        assert!(is_tailscale(&normal_ip, Some("tailscale0")));
        assert!(!is_tailscale(&normal_ip, Some("Ethernet")));
        assert!(!is_tailscale(&normal_ip, None));

        assert_eq!(format_ip_label(&loopback_ip, None), "127.0.0.1 (Localhost)");
        // CGNAT-only match is labeled CGNAT (could be an ISP range); a
        // Tailscale-named adapter keeps its real name in the label.
        assert_eq!(format_ip_label(&ts_ip, None), "100.101.102.103 (CGNAT)");
        assert_eq!(format_ip_label(&ts_ip, Some("Tailscale")), "100.101.102.103 (Tailscale)");
        assert_eq!(format_ip_label(&normal_ip, Some("Wi-Fi")), "192.168.1.10 (Wi-Fi)");
    }

    #[test]
    fn available_lan_ips_always_includes_loopback() {
        let ips = available_lan_ips();
        assert!(!ips.is_empty());
        assert!(ips.iter().any(|entry| entry.ip == "127.0.0.1"));
    }

    #[test]
    fn token_format_is_valid() {
        let token = format!("{}{}", uuid::Uuid::new_v4().simple(), uuid::Uuid::new_v4().simple());
        assert_eq!(token.len(), 64);
        assert!(token.chars().all(|c| c.is_ascii_hexdigit()));
    }
}
