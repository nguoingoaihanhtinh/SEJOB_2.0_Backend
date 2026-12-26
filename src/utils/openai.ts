/**
 * Shared OpenAI/OpenRouter client factory.
 *
 * Priority: OPENROUTER_API_KEY > LLM_API_KEY > OPENAI_API_KEY
 *
 * When OPENROUTER_API_KEY or LLM_API_KEY is present the client is pointed at
 * the OpenRouter base URL and uses qwen/qwen-2.5-coder-32b-instruct by default.
 * When only OPENAI_API_KEY is present it uses the standard OpenAI endpoint with
 * gpt-4o-mini.
 */
import OpenAI from "openai";

export const OPENROUTER_MODEL = "qwen/qwen-2.5-coder-32b-instruct";
export const OPENAI_MODEL = "gpt-4o-mini";

export const OPENROUTER_CHATBOT_MODEL = "openai/gpt-4o-mini";
export const OPENAI_CHATBOT_MODEL = "gpt-4o-mini";
export const DEFAULT_EMBEDDING_MODEL = "text-embedding-3-small";

/** Returns the active model name based on which key is configured. */
export function getModel(): string {
  if (process.env.CV_EXTRACTION_MODEL) return process.env.CV_EXTRACTION_MODEL;
  if (process.env.LLM_MODEL) return process.env.LLM_MODEL;

  return (process.env.OPENROUTER_API_KEY || process.env.LLM_API_KEY)
    ? OPENROUTER_MODEL
    : OPENAI_MODEL;
}

/**
 * Returns the model configured for SEBot (tool-calling capable).
 * Priority: CHATBOT_MODEL > OpenRouter default > OpenAI default.
 */
export function getChatbotModel(): string {
  const custom = process.env.CHATBOT_MODEL?.trim();
  if (custom) return custom;

  return (process.env.OPENROUTER_API_KEY || process.env.LLM_API_KEY)
    ? OPENROUTER_CHATBOT_MODEL
    : OPENAI_CHATBOT_MODEL;
}

/**
 * Returns a configured OpenAI client, or null if no API key is set.
 * Respects LLM_BASE_URL when set; otherwise routes OpenRouter/LLM keys to OpenRouter.
 */
export function getOpenAI(): OpenAI | null {
  const apiKey =
    process.env.OPENROUTER_API_KEY ||
    process.env.OPENAI_API_KEY ||
    process.env.LLM_API_KEY;

  if (!apiKey) return null;

  const customBaseUrl = process.env.LLM_BASE_URL?.trim();
  const isOpenRouterKey = !!(
    process.env.OPENROUTER_API_KEY || process.env.LLM_API_KEY
  );
  const baseURL = customBaseUrl || (isOpenRouterKey ? "https://openrouter.ai/api/v1" : undefined);
  const isOpenRouterEndpoint = Boolean(baseURL && baseURL.includes("openrouter.ai"));

  return new OpenAI({
    ...(baseURL ? { baseURL } : {}),
    apiKey,
    ...(isOpenRouterEndpoint
      ? {
          defaultHeaders: {
            "HTTP-Referer":
              process.env.OPENROUTER_SITE_URL || "http://localhost:3000",
            "X-Title":
              process.env.OPENROUTER_SITE_NAME || "SEJob-Recruiter-AI",
          },
        }
      : {}),
  });
}

/**
 * Returns a dedicated OpenAI-compatible client for SEBot when CHATBOT_API_KEY is configured
 * (e.g. NVIDIA NIM: https://integrate.api.nvidia.com/v1). Falls back to getOpenAI().
 */
export function getChatbotOpenAI(): OpenAI | null {
  const chatbotApiKey = process.env.CHATBOT_API_KEY?.trim();
  if (!chatbotApiKey) {
    return getOpenAI();
  }

  const baseURL =
    process.env.CHATBOT_BASE_URL?.trim() ||
    process.env.LLM_BASE_URL?.trim() ||
    undefined;
  const isOpenRouterEndpoint = Boolean(baseURL && baseURL.includes("openrouter.ai"));

  return new OpenAI({
    ...(baseURL ? { baseURL } : {}),
    apiKey: chatbotApiKey,
    ...(isOpenRouterEndpoint
      ? {
          defaultHeaders: {
            "HTTP-Referer":
              process.env.OPENROUTER_SITE_URL || "http://localhost:3000",
            "X-Title":
              process.env.OPENROUTER_SITE_NAME || "SEJob-Recruiter-AI",
          },
        }
      : {}),
  });
}

/**
 * Create a text embedding vector using the configured OpenAI/OpenRouter client.
 * Returns null gracefully when no API key is configured or the provider fails.
 */
export async function createEmbedding(text: string): Promise<number[] | null> {
  const cleaned = text.trim();
  if (!cleaned) return null;

  const client = getOpenAI();
  if (!client) return null;

  const model = process.env.EMBEDDING_MODEL?.trim() || DEFAULT_EMBEDDING_MODEL;

  try {
    const response = await client.embeddings.create({
      model,
      input: cleaned.slice(0, 8000),
    });
    const vector = response.data[0]?.embedding;
    return Array.isArray(vector) && vector.length > 0 ? vector : null;
  } catch {
    return null;
  }
}
