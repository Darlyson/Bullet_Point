//! Lê os vídeos de uma playlist pública/não-listada do YouTube (sem chave de API)
//! para exibir a fila de reprodução ("A seguir") dentro da janela YouTube.
//! Suporta o formato atual `lockupViewModel` (2026), o legado `playlistVideoRenderer`
//! e fallback via feed Atom (`/feeds/videos.xml?playlist_id=...`).

use serde::Serialize;
use serde_json::Value;

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct PlaylistItem {
  pub id: String,
  pub title: String,
  pub channel: String,
  pub duration: String,
}

fn text_of(v: &Value) -> String {
  if let Some(s) = v.get("content").and_then(|x| x.as_str()) {
    return s.to_string();
  }
  if let Some(s) = v.get("simpleText").and_then(|x| x.as_str()) {
    return s.to_string();
  }
  if let Some(runs) = v.get("runs").and_then(|x| x.as_array()) {
    let joined: String = runs.iter().filter_map(|r| r.get("text").and_then(|t| t.as_str())).collect();
    if !joined.is_empty() {
      return joined;
    }
  }
  String::new()
}

fn find_first_str<'a>(node: &'a Value, key: &str) -> Option<&'a str> {
  match node {
    Value::Object(map) => {
      if let Some(s) = map.get(key).and_then(|v| v.as_str()) {
        if !s.is_empty() {
          return Some(s);
        }
      }
      for v in map.values() {
        if let Some(found) = find_first_str(v, key) {
          return Some(found);
        }
      }
      None
    }
    Value::Array(arr) => {
      for v in arr {
        if let Some(found) = find_first_str(v, key) {
          return Some(found);
        }
      }
      None
    }
    _ => None,
  }
}

fn find_duration_in_lockup(lockup: &Value) -> String {
  fn walk(node: &Value) -> Option<String> {
    match node {
      Value::Object(map) => {
        if let Some(badge) = map.get("thumbnailBadgeViewModel") {
          if let Some(t) = badge.get("text").and_then(|x| x.as_str()) {
            if t.contains(':') {
              return Some(t.to_string());
            }
          }
        }
        for v in map.values() {
          if let Some(found) = walk(v) {
            return Some(found);
          }
        }
        None
      }
      Value::Array(arr) => {
        for v in arr {
          if let Some(found) = walk(v) {
            return Some(found);
          }
        }
        None
      }
      _ => None,
    }
  }
  walk(lockup).unwrap_or_default()
}

fn find_channel_in_lockup(meta: &Value) -> String {
  meta
    .pointer("/metadata/contentMetadataViewModel/metadataRows/0/metadataParts/0/text/content")
    .and_then(|v| v.as_str())
    .unwrap_or("")
    .to_string()
}

fn push_unique(out: &mut Vec<PlaylistItem>, item: PlaylistItem) {
  if !item.id.is_empty() && !item.title.is_empty() && !out.iter().any(|x| x.id == item.id) {
    out.push(item);
  }
}

fn collect_videos(node: &Value, out: &mut Vec<PlaylistItem>) {
  match node {
    Value::Object(map) => {
      // Formato atual do YouTube (2026): lockupViewModel
      if let Some(lockup) = map.get("lockupViewModel") {
        let id = lockup
          .get("contentId")
          .and_then(|x| x.as_str())
          .or_else(|| find_first_str(lockup, "videoId"))
          .unwrap_or("");
        if let Some(meta) = lockup.pointer("/metadata/lockupMetadataViewModel") {
          let title = meta.get("title").map(text_of).unwrap_or_default();
          if id.len() == 11 && !title.is_empty() {
            let channel = find_channel_in_lockup(meta);
            let duration = find_duration_in_lockup(lockup);
            push_unique(out, PlaylistItem { id: id.to_string(), title, channel, duration });
            return;
          }
        }
      }

      // Formato legado: playlistVideoRenderer / playlistPanelVideoRenderer
      for key in ["playlistVideoRenderer", "playlistPanelVideoRenderer"] {
        if let Some(r) = map.get(key) {
          if let Some(id) = r.get("videoId").and_then(|x| x.as_str()) {
            let title = r.get("title").map(text_of).unwrap_or_default();
            let channel = r.get("shortBylineText").map(text_of).unwrap_or_default();
            let duration = r.get("lengthText").map(text_of).unwrap_or_default();
            push_unique(out, PlaylistItem { id: id.to_string(), title, channel, duration });
            return;
          }
        }
      }

      for v in map.values() {
        collect_videos(v, out);
      }
    }
    Value::Array(arr) => {
      for v in arr {
        collect_videos(v, out);
      }
    }
    _ => {}
  }
}

fn extract_initial_data(html: &str) -> Option<Value> {
  for marker in ["var ytInitialData = ", "window[\"ytInitialData\"] = ", "ytInitialData = "] {
    if let Some(start_idx) = html.find(marker) {
      let rest = &html[start_idx + marker.len()..];
      if let Some(end_idx) = rest.find(";</script>") {
        let json_str = &rest[..end_idx];
        if let Ok(val) = serde_json::from_str::<Value>(json_str) {
          return Some(val);
        }
      }
    }
  }
  None
}

fn tag_value(chunk: &str, open: &str, close: &str) -> String {
  let Some(s) = chunk.find(open) else { return String::new() };
  let rest = &chunk[s + open.len()..];
  let Some(e) = rest.find(close) else { return String::new() };
  rest[..e]
    .replace("&amp;", "&")
    .replace("&quot;", "\"")
    .replace("&#39;", "'")
    .replace("&lt;", "<")
    .replace("&gt;", ">")
}

fn parse_rss_xml(xml: &str) -> Vec<PlaylistItem> {
  let mut out = Vec::new();
  for entry in xml.split("<entry>").skip(1) {
    let chunk = entry.split("</entry>").next().unwrap_or("");
    let id = tag_value(chunk, "<yt:videoId>", "</yt:videoId>");
    let title = tag_value(chunk, "<title>", "</title>");
    let channel = tag_value(chunk, "<name>", "</name>");
    push_unique(&mut out, PlaylistItem { id, title, channel, duration: String::new() });
  }
  out
}

#[tauri::command]
pub async fn youtube_playlist(list_id: String) -> Result<Vec<PlaylistItem>, String> {
  let clean = list_id.trim();
  if clean.is_empty() || !clean.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-') {
    return Err("ID de playlist inválido.".into());
  }

  let client = reqwest::Client::builder()
    .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
    .build()
    .map_err(|e| e.to_string())?;

  let mut items = Vec::new();
  let url = format!("https://www.youtube.com/playlist?list={clean}&hl=pt-BR");
  if let Ok(resp) = client
    .get(&url)
    .header("Accept-Language", "pt-BR,pt;q=0.9,en;q=0.8")
    .header("Cookie", "CONSENT=YES+cb")
    .send()
    .await
  {
    if let Ok(html) = resp.text().await {
      if let Some(data) = extract_initial_data(&html) {
        collect_videos(&data, &mut items);
      }
    }
  }

  // Fallback via feed Atom oficial do YouTube caso o HTML não retorne itens.
  if items.is_empty() {
    let rss_url = format!("https://www.youtube.com/feeds/videos.xml?playlist_id={clean}");
    if let Ok(resp) = client.get(&rss_url).send().await {
      if let Ok(xml) = resp.text().await {
        items = parse_rss_xml(&xml);
      }
    }
  }

  Ok(items)
}
