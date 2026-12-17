"use strict";

const mockCreate = jest.fn();
const mockGetConfig = jest.fn();
const mockGemini = jest.fn();

jest.mock("../../src/services/platform/ai-vendor.service", () => ({ getConfig: mockGetConfig }));
jest.mock("../../src/config/env", () => ({
  config: { GROQ_API_KEY: "", WHISPER_BASE_URL: "" },
}));
jest.mock("../../src/config/logger", () => ({
  logger: { warn: jest.fn() },
}));
jest.mock("../../src/services/ai/gemini-transcription.service", () => ({ transcribe: mockGemini }));
jest.mock("../../src/services/platform/service-health.service", () => ({
  assertAvailable: jest.fn(async () => undefined),
  success: jest.fn(),
  failure: jest.fn(),
}));
jest.mock("openai", () => {
  function OpenAI(options) {
    OpenAI.options = options;
    return { audio: { ["transcriptions"]: { create: mockCreate } } };
  }
  OpenAI.toFile = jest.fn(async (buffer, name, options) => ({ buffer, name, ...options }));
  return OpenAI;
}, { virtual: true });

const OpenAI = require("openai");
const transcription = require("../../src/services/ai/transcription.service");

describe("shared transcription vendor resolution", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockCreate.mockResolvedValue({ text: "Gate four is clear", duration: 2 });
    mockGetConfig.mockResolvedValue({
      vendor: "groq",
      api_key: "platform-key",
      endpoint_url: "https://api.groq.com/openai/v1",
      model: "whisper-large-v3",
      is_active: true,
    });
  });

  test("uses the Groq row configured in Platform Console when the caller supplies no vendor", async () => {
    const result = await transcription.transcribe({
      audio: Buffer.from("audio"),
      mimeType: "audio/webm",
    });

    expect(mockGetConfig).toHaveBeenCalledWith("groq");
    expect(OpenAI.options).toEqual({
      apiKey: "platform-key",
      baseURL: "https://api.groq.com/openai/v1",
    });
    expect(mockCreate).toHaveBeenCalledWith(expect.objectContaining({
      model: "whisper-large-v3",
    }));
    expect(result.text).toBe("Gate four is clear");
  });

  test("does not repeat the lookup when a worker already supplied the vendor", async () => {
    await transcription.transcribe({
      audio: Buffer.from("audio"),
      vendor: {
        api_key: "worker-key",
        endpoint_url: "https://worker.example/v1",
        model: "whisper-worker",
        is_active: true,
      },
    });

    expect(mockGetConfig).not.toHaveBeenCalled();
    expect(OpenAI.options.apiKey).toBe("worker-key");
    expect(mockCreate).toHaveBeenCalledWith(expect.objectContaining({ model: "whisper-worker" }));
  });

  test("a caller can switch off the SDK's own retries (the call pipeline gives Groq one attempt)", async () => {
    await transcription.transcribe({ audio: Buffer.from("audio"), mimeType: "audio/webm", maxRetries: 0 });
    expect(OpenAI.options).toEqual({
      apiKey: "platform-key",
      baseURL: "https://api.groq.com/openai/v1",
      maxRetries: 0,
    });
  });
});

describe("Gemini stands in when Groq cannot answer (owner, 17/12/2026: never fail)", () => {
  const groq429 = () => Object.assign(new Error("429 Rate limit reached for model `whisper-large-v3`. Please try again in 20s."), { status: 429 });

  beforeEach(() => {
    jest.clearAllMocks();
    mockGetConfig.mockResolvedValue({ vendor: "groq", api_key: "platform-key", endpoint_url: "https://api.groq.com/openai/v1", is_active: true });
    mockCreate.mockRejectedValue(groq429());
    mockGemini.mockResolvedValue({ text: "Le camion est parti", detected_language: "fr", audio_seconds: 3, provider: "gemini", model: "gemini-2.5-flash", usage: {} });
  });

  test("a voice note Groq refuses is transcribed by Gemini, with the caller's language hint", async () => {
    const out = await transcription.transcribe({ audio: Buffer.from("audio"), mimeType: "audio/webm", language: "fr" });
    expect(mockGemini).toHaveBeenCalledWith(expect.objectContaining({ purpose: "audio", language: "fr", mimeType: "audio/webm" }));
    expect(out).toMatchObject({ text: "Le camion est parti", provider: "gemini", audio_seconds: 3, segments: null });
  });

  test("while Groq is paused, Gemini is asked instead of answering \"temporarily unavailable\"", async () => {
    const health = require("../../src/services/platform/service-health.service");
    health.assertAvailable.mockRejectedValueOnce(Object.assign(new Error("Temporarily unavailable"), { code: "SERVICE_PAUSED" }));
    const out = await transcription.transcribe({ audio: Buffer.from("audio"), mimeType: "audio/webm" });
    expect(mockCreate).not.toHaveBeenCalled();
    expect(out.provider).toBe("gemini");
  });

  test("when Gemini fails too, Groq's own error is the one thrown", async () => {
    mockGemini.mockRejectedValue(new Error("Gemini stopped early (SAFETY)"));
    await expect(transcription.transcribe({ audio: Buffer.from("audio") })).rejects.toThrow(/429 Rate limit/);
  });

  test("the call pipeline keeps its own fallback: fallback false asks Groq only", async () => {
    await expect(transcription.transcribe({ audio: Buffer.from("audio"), fallback: false })).rejects.toThrow(/429/);
    expect(mockGemini).not.toHaveBeenCalled();
  });
});
