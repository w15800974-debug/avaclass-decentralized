use serde::Serialize;
use std::sync::Mutex;
use sysinfo::System;
use tauri::Manager;

/// Live hardware snapshot used by the front-end NodeScorer.
#[derive(Serialize, Default, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SystemStats {
    cpu_usage: f32,
    cpu_cores: usize,
    mem_total_mb: u64,
    mem_free_mb: u64,
    on_ac: Option<bool>,
    battery_percent: Option<f32>,
    os: String,
}

struct SysState(Mutex<System>);

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn read_battery() -> (Option<bool>, Option<f32>) {
    use starship_battery::{Manager as BatteryManager, State};
    let manager = match BatteryManager::new() {
        Ok(m) => m,
        Err(_) => return (None, None),
    };
    let batteries = match manager.batteries() {
        Ok(b) => b,
        Err(_) => return (None, None),
    };
    for battery in batteries.flatten() {
        let pct = battery.state_of_charge().value * 100.0;
        let on_ac = matches!(battery.state(), State::Charging | State::Full);
        return (Some(on_ac), Some(pct));
    }
    // Desktop without a battery: always plugged in.
    (Some(true), None)
}

#[cfg(any(target_os = "android", target_os = "ios"))]
fn read_battery() -> (Option<bool>, Option<f32>) {
    // Battery information on mobile is read from the WebView Battery API on the front-end.
    (None, None)
}

#[tauri::command]
fn get_system_stats(state: tauri::State<'_, SysState>) -> SystemStats {
    let (on_ac, battery_percent) = read_battery();
    let mut sys = state.0.lock().unwrap_or_else(|e| e.into_inner());
    sys.refresh_cpu_usage();
    sys.refresh_memory();
    let mut cores = sys.cpus().len();
    if cores == 0 {
        cores = std::thread::available_parallelism()
            .map(|n| n.get())
            .unwrap_or(2);
    }
    SystemStats {
        cpu_usage: sys.global_cpu_usage(),
        cpu_cores: cores,
        mem_total_mb: sys.total_memory() / 1_048_576,
        mem_free_mb: sys.available_memory() / 1_048_576,
        on_ac,
        battery_percent,
        os: std::env::consts::OS.to_string(),
    }
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            if let Some(hex) = input.get(i + 1..i + 3) {
                if let Ok(v) = u8::from_str_radix(hex, 16) {
                    out.push(v);
                    i += 3;
                    continue;
                }
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

fn sanitize_name(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| {
            if c.is_control() || matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|') {
                '_'
            } else {
                c
            }
        })
        .collect();
    let trimmed = cleaned.trim().trim_start_matches('.').to_string();
    if trimmed.is_empty() {
        "avaclass-file".to_string()
    } else {
        trimmed
    }
}

/// Saves a raw byte payload (sent from JS as ArrayBuffer) into the user's Downloads folder.
#[tauri::command]
fn save_bytes(app: tauri::AppHandle, request: tauri::ipc::Request<'_>) -> Result<String, String> {
    let data: Vec<u8> = match request.body() {
        tauri::ipc::InvokeBody::Raw(d) => d.clone(),
        _ => return Err("invalid body".into()),
    };
    let raw_name = request
        .headers()
        .get("x-name")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("avaclass-file")
        .to_string();
    let name = sanitize_name(&percent_decode(&raw_name));

    let resolver = app.path();
    let dir = resolver
        .download_dir()
        .or_else(|_| resolver.document_dir())
        .or_else(|_| resolver.app_data_dir())
        .map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;

    let mut target = dir.join(&name);
    let mut counter = 1;
    while target.exists() {
        let path = std::path::Path::new(&name);
        let stem = path
            .file_stem()
            .map(|s| s.to_string_lossy().to_string())
            .unwrap_or_else(|| "file".into());
        let ext = path
            .extension()
            .map(|s| format!(".{}", s.to_string_lossy()))
            .unwrap_or_default();
        target = dir.join(format!("{} ({}){}", stem, counter, ext));
        counter += 1;
    }
    std::fs::write(&target, data).map_err(|e| e.to_string())?;
    Ok(target.to_string_lossy().to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut sys = System::new();
    sys.refresh_cpu_all();
    sys.refresh_memory();

    tauri::Builder::default()
        .manage(SysState(Mutex::new(sys)))
        .invoke_handler(tauri::generate_handler![get_system_stats, save_bytes])
        .run(tauri::generate_context!())
        .expect("error while running AvaClass");
}
