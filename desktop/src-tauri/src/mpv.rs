//! mpv plays the picture. It runs as its own process and draws into the app's window, under the page, which is
//! transparent over the video (src/features/player/desktop.ts in the site). The page drives it with the commands
//! below and hears back from it through "mpv" events; this side speaks mpv's JSON IPC over a named pipe.

use serde_json::{json, Value};
use std::{
    os::windows::process::CommandExt,
    path::PathBuf,
    process::{Child, Command},
    sync::{
        atomic::{AtomicU32, Ordering},
        Mutex,
    },
    time::Duration,
};
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    net::windows::named_pipe::ClientOptions,
    sync::mpsc,
};
use windows_sys::Win32::{
    Foundation::{CloseHandle, HANDLE, HWND},
    System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation, SetInformationJobObject,
        JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    },
    UI::WindowsAndMessaging::{FindWindowExW, SetWindowPos, HWND_BOTTOM, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE},
};

/// What the page hears about. Time is sent at most every TIME_STEP and the page counts on between; everything else
/// is sent as it changes.
const OBSERVED: &[&str] = &[
    "time-pos",
    "pause",
    "duration",
    "paused-for-cache",
    "seeking",
    "eof-reached",
    "volume",
    "mute",
    "speed",
    "demuxer-cache-time",
    "width",
    "height",
    // What's really playing, for checking quality (scripts/e2e-desktop-quality.ts) and in DevTools: the decoder in
    // use, the file's picture (size, colours, Dolby Vision) and what reaches the screen, and frames dropped.
    "hwdec-current",
    "video-params",
    "frame-drop-count",
    "decoder-frame-drop-count",
];
const TIME_STEP: Duration = Duration::from_millis(250);
/// Properties the page may set. Anything else (mpv can run programs) stays out of the site's reach.
const SETTABLE: &[&str] = &["pause", "speed", "volume", "mute", "aid", "sid", "sub-delay"];

const CREATE_NO_WINDOW: u32 = 0x0800_0000;
static GENERATION: AtomicU32 = AtomicU32::new(0);

#[derive(Default)]
pub struct Mpv(Mutex<Option<Running>>);

struct Running {
    generation: u32,
    child: Child,
    tx: mpsc::UnboundedSender<Value>,
    _job: Job,
}

/// Closing this ends mpv with it, so a crash of the app can't leave a player running.
struct Job(HANDLE);
unsafe impl Send for Job {}
impl Drop for Job {
    fn drop(&mut self) {
        unsafe { CloseHandle(self.0) };
    }
}

impl Job {
    fn kill_on_close(child: &Child) -> Result<Job, String> {
        use std::os::windows::io::AsRawHandle;
        unsafe {
            let job = CreateJobObjectW(std::ptr::null(), std::ptr::null());
            if job.is_null() {
                return Err("couldn't create a job for mpv".into());
            }
            let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
            info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            SetInformationJobObject(
                job,
                JobObjectExtendedLimitInformation,
                &info as *const _ as *const _,
                std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
            );
            AssignProcessToJobObject(job, child.as_raw_handle() as HANDLE);
            Ok(Job(job))
        }
    }
}

impl Mpv {
    /// The running player's command line, starting mpv first if it isn't running.
    fn ensure(&self, app: &AppHandle) -> Result<mpsc::UnboundedSender<Value>, String> {
        let mut slot = self.0.lock().unwrap();
        if let Some(running) = slot.as_mut() {
            if matches!(running.child.try_wait(), Ok(None)) {
                return Ok(running.tx.clone());
            }
        }
        let running = spawn(app)?;
        let tx = running.tx.clone();
        *slot = Some(running);
        Ok(tx)
    }

    fn send(&self, command: Value) {
        if let Some(running) = self.0.lock().unwrap().as_ref() {
            let _ = running.tx.send(command);
        }
    }

    /// Forgets a player that has gone, unless a newer one has replaced it meanwhile.
    fn gone(&self, generation: u32) {
        let mut slot = self.0.lock().unwrap();
        if slot.as_ref().is_some_and(|r| r.generation == generation) {
            *slot = None;
        }
    }

    pub fn kill(&self) {
        if let Some(mut running) = self.0.lock().unwrap().take() {
            let _ = running.child.kill();
        }
    }
}

fn mpv_exe(app: &AppHandle) -> Result<PathBuf, String> {
    let bundled = app.path().resource_dir().map_err(|e| e.to_string())?.join("mpv").join("mpv.exe");
    if bundled.exists() {
        return Ok(bundled);
    }
    let local = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("mpv").join("mpv.exe");
    if local.exists() {
        return Ok(local);
    }
    Err("mpv.exe is missing from the app".into())
}

fn spawn(app: &AppHandle) -> Result<Running, String> {
    let window = app.get_webview_window("main").ok_or("the window is gone")?;
    let hwnd = window.hwnd().map_err(|e| e.to_string())?.0 as isize;
    let generation = GENERATION.fetch_add(1, Ordering::SeqCst) + 1;
    let pipe = format!(r"\\.\pipe\krida-mpv-{}-{}", std::process::id(), generation);
    // KRIDA_SILENT=1 (tests) plays with no sound device at all, so a test run never makes a noise.
    let silent = std::env::var("KRIDA_SILENT").is_ok_and(|v| v == "1");
    let child = Command::new(mpv_exe(app)?)
        .args(silent.then(|| "--ao=null".to_string()))
        .args([
            format!("--wid={hwnd}"),
            format!("--input-ipc-server={pipe}"),
            // Only what the app asks for: no mpv.conf, scripts, on-screen controller or key bindings of its own.
            "--config=no".into(),
            "--load-scripts=no".into(),
            "--terminal=no".into(),
            "--osc=no".into(),
            "--osd-level=0".into(),
            "--input-default-bindings=no".into(),
            "--input-vo-keyboard=no".into(),
            "--input-cursor=no".into(),
            "--cursor-autohide=no".into(),
            "--ytdl=no".into(),
            // Idle between titles, as a black window under the page, ready for the next one.
            "--idle=yes".into(),
            "--force-window=yes".into(),
            "--keep-open=yes".into(),
            "--pause".into(),
            // The GPU decodes; libplacebo renders, tone-mapping HDR for an SDR screen and passing it to an HDR one.
            "--vo=gpu-next".into(),
            "--hwdec=auto-safe".into(),
            "--target-colorspace-hint=auto".into(),
            // Subtitles start off: the page turns on one of the file's own tracks (`sid`), or draws OpenSubtitles itself.
            "--sid=no".into(),
            "--sub-auto=no".into(),
            "--audio-display=no".into(),
            // Windows' media controls would pause mpv behind the party's back; the page owns play and pause.
            "--media-controls=no".into(),
            "--cache=yes".into(),
            // Read ahead about 25 s of an 80 Mbps 4K remux, 50 s of a typical 4K film: plenty from a fast CDN, and
            // half the memory of mpv's 512 MB default on a laptop that's short of it.
            "--demuxer-max-bytes=256MiB".into(),
            "--demuxer-max-back-bytes=64MiB".into(),
            "--demuxer-readahead-secs=120".into(),
            "--network-timeout=30".into(),
        ])        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .map_err(|e| format!("couldn't start mpv: {e}"))?;
    let job = Job::kill_on_close(&child)?;
    let (tx, rx) = mpsc::unbounded_channel();
    tauri::async_runtime::spawn(pump(app.clone(), pipe, rx, hwnd, generation));
    Ok(Running { generation, child, tx, _job: job })
}

/// mpv makes its own window inside ours, on top of the page. It goes to the bottom, under the page.
fn sink_window(parent: isize) -> bool {
    let class: Vec<u16> = "mpv\0".encode_utf16().collect();
    unsafe {
        let child: HWND = FindWindowExW(parent as HWND, std::ptr::null_mut(), class.as_ptr(), std::ptr::null());
        if child.is_null() {
            return false;
        }
        SetWindowPos(child, HWND_BOTTOM, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
        true
    }
}

/// Connects to mpv's pipe and passes messages both ways until mpv exits.
async fn pump(app: AppHandle, pipe: String, mut rx: mpsc::UnboundedReceiver<Value>, hwnd: isize, generation: u32) {
    let mut client = None;
    for _ in 0..200 {
        match ClientOptions::new().open(&pipe) {
            Ok(c) => {
                client = Some(c);
                break;
            }
            Err(_) => tokio::time::sleep(Duration::from_millis(25)).await,
        }
    }
    let Some(client) = client else {
        let _ = app.emit("mpv", json!({ "event": "exit", "error": "mpv didn't start" }));
        app.state::<Mpv>().gone(generation);
        return;
    };
    for _ in 0..80 {
        if sink_window(hwnd) {
            break;
        }
        tokio::time::sleep(Duration::from_millis(25)).await;
    }

    let (read, mut write) = tokio::io::split(client);
    let observe = OBSERVED
        .iter()
        .enumerate()
        .map(|(i, name)| json!({ "command": ["observe_property", i + 1, name] }));
    tauri::async_runtime::spawn(async move {
        for line in observe {
            if write.write_all(format!("{line}\n").as_bytes()).await.is_err() {
                return;
            }
        }
        while let Some(command) = rx.recv().await {
            let line = format!("{}\n", json!({ "command": command }));
            if write.write_all(line.as_bytes()).await.is_err() {
                return;
            }
        }
    });

    let mut lines = BufReader::new(read).lines();
    let mut time = Value::Null;
    let mut time_sent = Value::Null;
    let mut tick = tokio::time::interval(TIME_STEP);
    loop {
        tokio::select! {
            line = lines.next_line() => {
                let Ok(Some(line)) = line else { break };
                let Ok(message) = serde_json::from_str::<Value>(&line) else { continue };
                match message.get("event").and_then(Value::as_str) {
                    Some("property-change") => {
                        let name = message["name"].as_str().unwrap_or_default();
                        if name == "time-pos" {
                            time = message["data"].clone();
                            continue;
                        }
                        time_sent = time.clone();
                        let _ = app.emit("mpv", json!({ "name": name, "value": message["data"], "time": time }));
                    }
                    Some(event @ ("file-loaded" | "seek" | "playback-restart" | "end-file")) => {
                        time_sent = time.clone();
                        let _ = app.emit("mpv", json!({ "event": event, "reason": message["reason"], "error": message["file_error"], "time": time }));
                    }
                    _ => {}
                }
            }
            _ = tick.tick() => {
                if time != time_sent {
                    time_sent = time.clone();
                    let _ = app.emit("mpv", json!({ "name": "time-pos", "value": time, "time": time }));
                }
            }
        }
    }
    let _ = app.emit("mpv", json!({ "event": "exit" }));
    app.state::<Mpv>().gone(generation);
}

fn playable(url: &str) -> Result<(), String> {
    let parsed = url::Url::parse(url).map_err(|_| "not a link".to_string())?;
    match parsed.scheme() {
        "http" | "https" => Ok(()),
        _ => Err("only web links play".into()),
    }
}

/// Plays `url` from `start` seconds, paused or not, on audio track `aid` (mpv counts from 1).
#[tauri::command]
pub fn mpv_load(
    app: AppHandle,
    mpv: State<Mpv>,
    url: String,
    start: f64,
    paused: bool,
    aid: Option<u32>,
    title: Option<String>,
) -> Result<(), String> {
    playable(&url)?;
    let tx = mpv.ensure(&app)?;
    let send = |command: Value| tx.send(command).map_err(|_| "mpv has stopped".to_string());
    send(json!(["set_property", "force-media-title", title.unwrap_or_default()]))?;
    send(json!(["set_property", "pause", paused]))?;
    let aid = aid.map_or("auto".to_string(), |a| a.to_string());
    send(json!(["loadfile", url, "replace", -1, format!("start={:.3},aid={aid}", start.max(0.0))]))
}

#[tauri::command]
pub fn mpv_seek(mpv: State<Mpv>, time: f64) {
    mpv.send(json!(["seek", time.max(0.0), "absolute"]));
}

#[tauri::command]
pub fn mpv_set(mpv: State<Mpv>, name: String, value: Value) -> Result<(), String> {
    if !SETTABLE.contains(&name.as_str()) {
        return Err(format!("{name} can't be set"));
    }
    mpv.send(json!(["set_property", name, value]));
    Ok(())
}

/// Stops playing and leaves mpv idle, a black window under the page.
#[tauri::command]
pub fn mpv_stop(mpv: State<Mpv>) {
    mpv.send(json!(["stop"]));
}
