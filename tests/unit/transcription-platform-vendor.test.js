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

describe("what a call asks for (group calls, G4)", () => {
  const health = require("../../src/services/platform/service-health.service");
  beforeEach(() => {
    jest.clearAllMocks();
    health.isRateLimited = (err) => err.status === 429;
    mockGetConfig.mockResolvedValue({ vendor: "groq", api_key: "k", model: "whisper-large-v3-turbo", is_active: true });
  });

  test("the time of each word, only when it is asked for", async () => {
    mockCreate.mockResolvedValue({ text: "Good morning", duration: 2, language: "english", segments: [{ start: 0, end: 1, text: " Good morning" }], words: [{ word: "Good", start: 0, end: 0.4 }, { word: "morning", start: 0.4, end: 1 }, { word: "", start: 1, end: 1 }] });
    const out = await transcription.transcribe({ audio: Buffer.from("a"), detectLanguage: true, wordTimes: true });
    expect(mockCreate.mock.calls[0][0]).toMatchObject({ response_format: "verbose_json", timestamp_granularities: ["word", "segment"] });
    expect(out.words).toEqual([{ word: "Good", start: 0, end: 0.4 }, { word: "morning", start: 0.4, end: 1 }]);
    const plain = await transcription.transcribe({ audio: Buffer.from("a"), detectLanguage: true });
    expect(mockCreate.mock.calls[1][0]).not.toHaveProperty("timestamp_granularities");
    expect(plain).not.toHaveProperty("words");
  });

  test("a full hour is no fault when the caller waits for it; anything else is", async () => {
    const ask = (more) => transcription.transcribe({ audio: Buffer.from("a"), fallback: false, ...more }).catch(() => {});
    mockCreate.mockRejectedValue(Object.assign(new Error("429 rate limit"), { status: 429 }));
    await ask({ limitIsNoFault: true });
    expect(health.failure).not.toHaveBeenCalled();
    await ask({});
    expect(health.failure).toHaveBeenCalledTimes(1);
    mockCreate.mockRejectedValue(Object.assign(new Error("500"), { status: 500 }));
    await ask({ limitIsNoFault: true });
    expect(health.failure).toHaveBeenCalledTimes(2);
  });
});
