use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{mpsc, Mutex};
use std::time::Duration;
use tauri::Manager;

const MCP_ADDR: &str = "127.0.0.1:47821";
static NEXT_ID: AtomicU64 = AtomicU64::new(1);

struct Pending(Mutex<HashMap<u64, mpsc::Sender<String>>>);

#[tauri::command]
fn mcp_reply(id: u64, payload: String, state: tauri::State<'_, Pending>) {
  if let Ok(mut map) = state.0.lock() {
    if let Some(tx) = map.remove(&id) {
      let _ = tx.send(payload);
    }
  }
}

fn js_quote(s: &str) -> String {
  let mut out = String::with_capacity(s.len() + 2);
  out.push('"');
  for ch in s.chars() {
    match ch {
      '\\' => out.push_str("\\\\"),
      '"' => out.push_str("\\\""),
      '\n' => out.push_str("\\n"),
      '\r' => out.push_str("\\r"),
      '\t' => out.push_str("\\t"),
      '\u{2028}' => out.push_str("\\u2028"),
      '\u{2029}' => out.push_str("\\u2029"),
      c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
      c => out.push(c),
    }
  }
  out.push('"');
  out
}

fn respond(stream: &mut TcpStream, status: &str, body: &str) {
  let resp = format!(
    "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
    body.len()
  );
  let _ = stream.write_all(resp.as_bytes());
}

fn handle_client(mut stream: TcpStream, app: &tauri::AppHandle) {
  let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
  let mut reader = BufReader::new(match stream.try_clone() {
    Ok(s) => s,
    Err(_) => return,
  });
  let mut req_line = String::new();
  if reader.read_line(&mut req_line).unwrap_or(0) == 0 {
    return;
  }
  let mut content_len: usize = 0;
  loop {
    let mut line = String::new();
    if reader.read_line(&mut line).unwrap_or(0) == 0 || line == "\r\n" || line == "\n" {
      break;
    }
    if let Some((k, v)) = line.split_once(':') {
      if k.eq_ignore_ascii_case("content-length") {
        content_len = v.trim().parse().unwrap_or(0);
      }
    }
  }
  if req_line.starts_with("GET /health") {
    respond(&mut stream, "200 OK", r#"{"ok":true}"#);
    return;
  }
  if !req_line.starts_with("POST /rpc") || content_len > 1_048_576 {
    respond(&mut stream, "400 Bad Request", r#"{"error":"Use POST /rpc with JSON body <= 1MB"}"#);
    return;
  }
  let mut buf = vec![0u8; content_len];
  if reader.read_exact(&mut buf).is_err() {
    respond(&mut stream, "400 Bad Request", r#"{"error":"Incomplete request body"}"#);
    return;
  }
  let body = match String::from_utf8(buf) {
    Ok(s) => s,
    Err(_) => {
      respond(&mut stream, "400 Bad Request", r#"{"error":"Body must be UTF-8 JSON"}"#);
      return;
    }
  };
  let Some(win) = app.get_webview_window("main") else {
    respond(&mut stream, "503 Service Unavailable", r#"{"error":"Main window not ready"}"#);
    return;
  };
  let id = NEXT_ID.fetch_add(1, Ordering::Relaxed);
  let (tx, rx) = mpsc::channel();
  if let Ok(mut map) = app.state::<Pending>().0.lock() {
    map.insert(id, tx);
  }
  let script = format!("window.__mcpHandle && window.__mcpHandle({id}, {});", js_quote(&body));
  if win.eval(&script).is_err() {
    if let Ok(mut map) = app.state::<Pending>().0.lock() {
      map.remove(&id);
    }
    respond(&mut stream, "500 Internal Server Error", r#"{"error":"Failed to invoke app bridge"}"#);
    return;
  }
  match rx.recv_timeout(Duration::from_secs(10)) {
    Ok(reply) => respond(&mut stream, "200 OK", &reply),
    Err(_) => {
      if let Ok(mut map) = app.state::<Pending>().0.lock() {
        map.remove(&id);
      }
      respond(&mut stream, "504 Gateway Timeout", r#"{"error":"Timed out waiting for Room Planner"}"#);
    }
  }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  tauri::Builder::default()
    .manage(Pending(Mutex::new(HashMap::new())))
    .invoke_handler(tauri::generate_handler![mcp_reply])
    .setup(|app| {
      let handle = app.handle().clone();
      std::thread::spawn(move || {
        // Loopback-only local MCP bridge; silently skipped if another instance already bound it.
        if let Ok(listener) = TcpListener::bind(MCP_ADDR) {
          for stream in listener.incoming().flatten() {
            handle_client(stream, &handle);
          }
        }
      });
      Ok(())
    })
    .run(tauri::generate_context!())
    .expect("error while building tauri application");
}
