use serde::{Deserialize, Serialize};
use std::time::Duration;

pub const DEFAULT_OLLAMA_URL: &str = "http://127.0.0.1:11434";
pub const DEFAULT_LM_STUDIO_URL: &str = "http://127.0.0.1:1234";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalAiProviderProbe {
    pub provider: String, // "ollama" | "lmstudio" | "custom"
    pub base_url: String,
    pub reachable: bool,
    pub models: Vec<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalAiChatMessage {
    pub role: String, // "user" | "assistant" | "system"
    pub content: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalAiAnswer {
    pub answer: String,
    pub model: String,
    pub provider: String,
}

pub fn normalize_local_ai_base_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        return Err("Local AI URL cannot be empty".to_string());
    }
    let lower = trimmed.to_ascii_lowercase();
    if !(lower.starts_with("http://") || lower.starts_with("https://")) {
        return Err("Local AI URL must start with http:// or https://".to_string());
    }
    Ok(trimmed.to_string())
}

fn build_client(timeout_secs: u64) -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .user_agent("marginalia-desktop")
        .connect_timeout(Duration::from_millis(1500))
        .timeout(Duration::from_secs(timeout_secs))
        .build()
        .map_err(|err| format!("Failed to build HTTP client: {err}"))
}

#[derive(Deserialize)]
struct OllamaTagsResp {
    #[serde(default)]
    models: Vec<OllamaTagEntry>,
}

#[derive(Deserialize)]
struct OllamaTagEntry {
    name: String,
}

#[derive(Deserialize)]
struct OpenAiModelsResp {
    #[serde(default)]
    data: Vec<OpenAiModelEntry>,
}

#[derive(Deserialize)]
struct OpenAiModelEntry {
    id: String,
}

pub async fn probe_ollama(base_url: &str) -> LocalAiProviderProbe {
    let Ok(clean) = normalize_local_ai_base_url(base_url) else {
        return LocalAiProviderProbe {
            provider: "ollama".to_string(),
            base_url: base_url.to_string(),
            reachable: false,
            models: Vec::new(),
            error: Some("Invalid Ollama URL".to_string()),
        };
    };
    let Ok(client) = build_client(3) else {
        return LocalAiProviderProbe {
            provider: "ollama".to_string(),
            base_url: clean,
            reachable: false,
            models: Vec::new(),
            error: Some("HTTP client error".to_string()),
        };
    };

    let url = format!("{clean}/api/tags");
    match client.get(&url).send().await {
        Ok(resp) if resp.status().is_success() => match resp.json::<OllamaTagsResp>().await {
            Ok(parsed) => {
                let mut models: Vec<String> = parsed.models.into_iter().map(|m| m.name).collect();
                models.sort();
                models.dedup();
                LocalAiProviderProbe {
                    provider: "ollama".to_string(),
                    base_url: clean,
                    reachable: true,
                    models,
                    error: None,
                }
            }
            Err(err) => LocalAiProviderProbe {
                provider: "ollama".to_string(),
                base_url: clean,
                reachable: true,
                models: Vec::new(),
                error: Some(format!("Unexpected Ollama response: {err}")),
            },
        },
        Ok(resp) => LocalAiProviderProbe {
            provider: "ollama".to_string(),
            base_url: clean,
            reachable: false,
            models: Vec::new(),
            error: Some(format!("HTTP {}", resp.status())),
        },
        Err(_) => LocalAiProviderProbe {
            provider: "ollama".to_string(),
            base_url: clean,
            reachable: false,
            models: Vec::new(),
            error: None,
        },
    }
}

pub async fn probe_openai_compat(provider: &str, base_url: &str) -> LocalAiProviderProbe {
    let Ok(clean) = normalize_local_ai_base_url(base_url) else {
        return LocalAiProviderProbe {
            provider: provider.to_string(),
            base_url: base_url.to_string(),
            reachable: false,
            models: Vec::new(),
            error: Some("Invalid endpoint URL".to_string()),
        };
    };
    let Ok(client) = build_client(3) else {
        return LocalAiProviderProbe {
            provider: provider.to_string(),
            base_url: clean,
            reachable: false,
            models: Vec::new(),
            error: Some("HTTP client error".to_string()),
        };
    };

    let endpoint = if clean.ends_with("/v1") {
        format!("{clean}/models")
    } else {
        format!("{clean}/v1/models")
    };

    match client.get(&endpoint).send().await {
        Ok(resp) if resp.status().is_success() => match resp.json::<OpenAiModelsResp>().await {
            Ok(parsed) => {
                let mut models: Vec<String> = parsed.data.into_iter().map(|m| m.id).collect();
                models.sort();
                models.dedup();
                LocalAiProviderProbe {
                    provider: provider.to_string(),
                    base_url: clean,
                    reachable: true,
                    models,
                    error: None,
                }
            }
            Err(err) => LocalAiProviderProbe {
                provider: provider.to_string(),
                base_url: clean,
                reachable: true,
                models: Vec::new(),
                error: Some(format!("Unexpected response: {err}")),
            },
        },
        Ok(resp) => LocalAiProviderProbe {
            provider: provider.to_string(),
            base_url: clean,
            reachable: false,
            models: Vec::new(),
            error: Some(format!("HTTP {}", resp.status())),
        },
        Err(_) => LocalAiProviderProbe {
            provider: provider.to_string(),
            base_url: clean,
            reachable: false,
            models: Vec::new(),
            error: None,
        },
    }
}

pub async fn probe_all_local_ai(
    ollama_url: Option<String>,
    lmstudio_url: Option<String>,
) -> Vec<LocalAiProviderProbe> {
    let o_url = ollama_url
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| DEFAULT_OLLAMA_URL.to_string());
    let l_url = lmstudio_url
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| DEFAULT_LM_STUDIO_URL.to_string());

    let ollama_task = tauri::async_runtime::spawn(async move { probe_ollama(&o_url).await });
    let lmstudio_task =
        tauri::async_runtime::spawn(async move { probe_openai_compat("lmstudio", &l_url).await });
    let ollama = ollama_task
        .await
        .unwrap_or_else(|_| LocalAiProviderProbe {
            provider: "ollama".to_string(),
            base_url: DEFAULT_OLLAMA_URL.to_string(),
            reachable: false,
            models: Vec::new(),
            error: Some("Probe task failed".to_string()),
        });
    let lmstudio = lmstudio_task
        .await
        .unwrap_or_else(|_| LocalAiProviderProbe {
            provider: "lmstudio".to_string(),
            base_url: DEFAULT_LM_STUDIO_URL.to_string(),
            reachable: false,
            models: Vec::new(),
            error: Some("Probe task failed".to_string()),
        });
    vec![ollama, lmstudio]
}

#[derive(Deserialize)]
struct OllamaChatResp {
    message: Option<OllamaChatMsg>,
    model: Option<String>,
}

#[derive(Deserialize)]
struct OllamaChatMsg {
    content: Option<String>,
}

#[derive(Deserialize)]
struct OpenAiChatResp {
    choices: Option<Vec<OpenAiChoice>>,
    model: Option<String>,
}

#[derive(Deserialize)]
struct OpenAiChoice {
    message: Option<OpenAiMsg>,
}

#[derive(Deserialize)]
struct OpenAiMsg {
    content: Option<String>,
}

pub async fn ask_local_ai_inner(
    provider: &str,
    base_url: &str,
    model: &str,
    system_prompt: &str,
    messages: Vec<LocalAiChatMessage>,
) -> Result<LocalAiAnswer, String> {
    let clean_url = normalize_local_ai_base_url(base_url)?;
    let clean_model = model.trim();
    if clean_model.is_empty() {
        return Err("Select a local AI model first in Settings → AI & MCP.".to_string());
    }

    let client = build_client(180)?;
    let mut full_messages = Vec::with_capacity(messages.len() + 1);
    if !system_prompt.trim().is_empty() {
        full_messages.push(serde_json::json!({
            "role": "system",
            "content": system_prompt.trim(),
        }));
    }
    for m in messages {
        full_messages.push(serde_json::json!({
            "role": m.role,
            "content": m.content,
        }));
    }

    if provider.eq_ignore_ascii_case("ollama") {
        let url = format!("{clean_url}/api/chat");
        let body = serde_json::json!({
            "model": clean_model,
            "messages": full_messages,
            "stream": false,
        });
        let resp = client
            .post(&url)
            .json(&body)
            .send()
            .await
            .map_err(|err| format!("Could not reach Ollama at {clean_url}: {err}"))?;
        if !resp.status().is_success() {
            let status = resp.status();
            let detail = resp.text().await.unwrap_or_default();
            return Err(format!("Ollama error ({status}): {}", detail.trim()));
        }
        let parsed: OllamaChatResp = resp
            .json()
            .await
            .map_err(|err| format!("Invalid Ollama chat response: {err}"))?;
        let answer = parsed
            .message
            .and_then(|m| m.content)
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .ok_or_else(|| "Ollama returned an empty response.".to_string())?;
        return Ok(LocalAiAnswer {
            answer,
            model: parsed.model.unwrap_or_else(|| clean_model.to_string()),
            provider: "ollama".to_string(),
        });
    }

    // OpenAI-compatible local server (LM Studio / llama-server / custom)
    let endpoint = if clean_url.ends_with("/v1") {
        format!("{clean_url}/chat/completions")
    } else {
        format!("{clean_url}/v1/chat/completions")
    };
    let body = serde_json::json!({
        "model": clean_model,
        "messages": full_messages,
        "temperature": 0.4,
        "stream": false,
    });
    let resp = client
        .post(&endpoint)
        .json(&body)
        .send()
        .await
        .map_err(|err| format!("Could not reach local AI server at {clean_url}: {err}"))?;
    if !resp.status().is_success() {
        let status = resp.status();
        let detail = resp.text().await.unwrap_or_default();
        return Err(format!("Local AI error ({status}): {}", detail.trim()));
    }
    let parsed: OpenAiChatResp = resp
        .json()
        .await
        .map_err(|err| format!("Invalid local AI response: {err}"))?;
    let answer = parsed
        .choices
        .and_then(|mut c| c.pop())
        .and_then(|c| c.message)
        .and_then(|m| m.content)
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "Local AI server returned an empty response.".to_string())?;

    Ok(LocalAiAnswer {
        answer,
        model: parsed.model.unwrap_or_else(|| clean_model.to_string()),
        provider: provider.to_string(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_and_normalizes_local_ai_urls() {
        assert_eq!(
            normalize_local_ai_base_url("http://127.0.0.1:11434/").unwrap(),
            "http://127.0.0.1:11434"
        );
        assert_eq!(
            normalize_local_ai_base_url("  http://localhost:1234/v1/ ").unwrap(),
            "http://localhost:1234/v1"
        );
        assert!(normalize_local_ai_base_url("").is_err());
        assert!(normalize_local_ai_base_url("ftp://127.0.0.1:11434").is_err());
    }
}
