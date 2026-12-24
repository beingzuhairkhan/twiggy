import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AppConfig } from '../config/configuration';
import { AppException } from '../common/exceptions/app-exception';
import { ERROR_CODES } from '../common/constants/error-codes';
import { HttpStatus } from '@nestjs/common';
import { getEnv } from '../config/env.helper';

export interface TranscriptionResult {
  text: string;
  language: string;
  confidence?: number;
}

export interface SpeechSynthesisResult {
  audioBase64: string;
  format: string;
}

export interface VoiceProvider {
  transcribe(audio: Buffer, contentType: string): Promise<TranscriptionResult>;
  synthesize(text: string): Promise<SpeechSynthesisResult>;
  detectLanguage(text: string): string;
}

/**
 * Sarvam AI adapter. Implements speech-to-text, text-to-speech and
 * Hinglish/Hindi/English language detection behind the VoiceProvider
 * interface. Requires SARVAM_API_KEY; all requests have timeouts and never
 * expose credentials.
 */
@Injectable()
export class SarvamService implements VoiceProvider {
  private readonly logger = new Logger(SarvamService.name);
  private readonly apiKey?: string;
  private readonly timeoutMs = 15000;
  private readonly baseUrl = 'https://api.sarvam.ai';

  constructor(private readonly config: ConfigService<AppConfig, true>) {
    this.apiKey = getEnv(config, 'SARVAM_API_KEY');
  }

  isConfigured(): boolean {
    return Boolean(this.apiKey);
  }

  async transcribe(audio: Buffer, contentType: string): Promise<TranscriptionResult> {
    if (!this.isConfigured()) {
      throw new AppException(
        ERROR_CODES.VOICE_PROVIDER_UNAVAILABLE,
        'Voice transcription requires SARVAM_API_KEY to be configured.',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const form = new FormData();
      form.append('file', new Blob([new Uint8Array(audio)], { type: contentType }), 'audio.wav');
      form.append('model', 'saarika:v2');
      form.append('language_code', 'unknown');
      const res = await fetch(`${this.baseUrl}/speech-to-text`, {
        method: 'POST',
        headers: { 'api-subscription-key': this.apiKey ?? '' },
        body: form,
        signal: controller.signal,
      });
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        throw new AppException(ERROR_CODES.VOICE_PROVIDER_UNAVAILABLE, `Sarvam transcription failed (${res.status}).`, HttpStatus.BAD_GATEWAY, { status: res.status });
      }
      const data = (await res.json()) as { transcript?: string; language_code?: string };
      const text = data.transcript ?? '';
      const language = data.language_code && data.language_code !== 'unknown'
        ? data.language_code
        : this.detectLanguage(text);
      return { text, language };
    } catch (err) {
      if (err instanceof AppException) throw err;
      if (err instanceof Error && err.name === 'AbortError') {
        throw new AppException(ERROR_CODES.VOICE_PROVIDER_UNAVAILABLE, 'Sarvam transcription timed out.', HttpStatus.GATEWAY_TIMEOUT);
      }
      throw new AppException(ERROR_CODES.VOICE_PROVIDER_UNAVAILABLE, 'Voice transcription failed.', HttpStatus.BAD_GATEWAY);
    } finally {
      clearTimeout(timeout);
    }
  }

  async synthesize(text: string): Promise<SpeechSynthesisResult> {
    if (!this.isConfigured()) {
      throw new AppException(
        ERROR_CODES.VOICE_PROVIDER_UNAVAILABLE,
        'Voice synthesis requires SARVAM_API_KEY to be configured.',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    const normalizedText = text.trim().slice(0, 2500);
    if (!normalizedText) {
      throw new AppException(
        ERROR_CODES.VOICE_PROVIDER_UNAVAILABLE,
        'Speech synthesis requires non-empty text.',
        HttpStatus.BAD_REQUEST,
      );
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const res = await fetch(`${this.baseUrl}/text-to-speech`, {
        method: 'POST',
        headers: {
          'api-subscription-key': this.apiKey ?? '',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          text: normalizedText,
          model: 'bulbul:v4-flash',
          speaker: 'shubh_enhi_ads',
          language_code: this.detectLanguage(normalizedText) === 'en-IN' ? 'en-IN' : 'hi-IN',
        }),
        signal: controller.signal,
      });
      if (!res.ok) {
        const errorBody = await res.text().catch(() => '');
        this.logger.error(`Sarvam TTS failed (${res.status}): ${errorBody}`);
        throw new AppException(ERROR_CODES.VOICE_PROVIDER_UNAVAILABLE, `Sarvam TTS failed (${res.status}).`, HttpStatus.BAD_GATEWAY);
      }
      const data = (await res.json()) as { audio?: string; audios?: string[] };
      const audio = data.audio ?? data.audios?.[0];
      if (!audio) {
        this.logger.error('Sarvam TTS returned no audio data.');
        throw new AppException(ERROR_CODES.VOICE_PROVIDER_UNAVAILABLE, 'Sarvam TTS returned no audio data.', HttpStatus.BAD_GATEWAY);
      }
      return { audioBase64: audio ?? '', format: 'wav' };
    } catch (err) {
      if (err instanceof AppException) throw err;
      if (err instanceof Error && err.name === 'AbortError') {
        throw new AppException(ERROR_CODES.VOICE_PROVIDER_UNAVAILABLE, 'Sarvam synthesis timed out.', HttpStatus.GATEWAY_TIMEOUT);
      }
      throw new AppException(ERROR_CODES.VOICE_PROVIDER_UNAVAILABLE, 'Voice synthesis failed.', HttpStatus.BAD_GATEWAY);
    } finally {
      clearTimeout(timeout);
    }
  }

  detectLanguage(text: string): string {
    // Simple heuristic: Devanagari presence → Hindi; mixed Latin+Hindi keywords → Hinglish.
    if (/[\u0900-\u097F]/.test(text)) return 'hi-IN';
    const hinglishWords = [
      'kya', 'hai', 'nahi', 'acha', 'theek', 'mujhe', 'chahiye', 'bhai', 'kaise', 'kab', 'kyun',
      'milega', 'chalo', 'do', 'dikhao', 'samajh', 'bhook', 'khana', 'pizza', 'biryani',
    ];
    const words = text.toLowerCase().split(/\s+/);
    const hinglishHits = words.filter((w) => hinglishWords.includes(w)).length;
    if (hinglishHits >= 1) return 'hi-IN-hinglish';
    return 'en-IN';
  }
}
