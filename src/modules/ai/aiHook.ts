/**
 * AvaClass AI module (extension point).
 *
 * The classroom never depends on an external AI service. This module defines a small,
 * provider-based API so that local models (Whisper.cpp, Ollama, WebGPU models) or any
 * HTTP API can later be plugged in to generate Persian study notes and quizzes
 * from the class audio / transcript.
 *
 *   registerAiProvider({ name: 'my-local-llm', transcribe, summarize, generateQuiz })
 *
 * Without a registered provider a lightweight offline heuristic is used, so the
 * feature works out of the box.
 */

export interface TranscriptSegment {
  start: number;
  end: number;
  text: string;
  speaker?: string;
}

export interface QuizQuestion {
  question: string;
  answer: string;
  options: string[];
}

export interface AiProvider {
  name: string;
  /** audio blob of the class recording (webm/opus) -> transcript segments */
  transcribe?(audio: Blob, opts?: { language?: string }): Promise<TranscriptSegment[]>;
  /** transcript text -> study notes (Persian) */
  summarize?(text: string, opts?: { maxPoints?: number }): Promise<string>;
  /** transcript text -> multiple-choice questions (Persian) */
  generateQuiz?(text: string, count: number): Promise<QuizQuestion[]>;
}

let provider: AiProvider | null = null;
const audioListeners = new Set<(chunk: Blob) => void>();

export function registerAiProvider(p: AiProvider | null) {
  provider = p;
}
export function getAiProvider(): AiProvider | null {
  return provider;
}

/** Subscribe to audio chunks of the mixed class audio (hook for live transcription). */
export function onClassAudioChunk(fn: (chunk: Blob) => void): () => void {
  audioListeners.add(fn);
  return () => audioListeners.delete(fn);
}
export function emitClassAudioChunk(chunk: Blob) {
  audioListeners.forEach((fn) => fn(chunk));
}

/** Builds a ready-to-use Persian prompt for any LLM. */
export function buildPersianPrompt(kind: 'notes' | 'quiz', transcript: string, count = 5): string {
  const head =
    kind === 'notes'
      ? 'متن زیر رونوشت یک جلسه کلاس آنلاین است. یک جزوه منظم و خلاصه به زبان فارسی با سرفصل و نکات کلیدی بنویس.'
      : `از متن زیر ${count} سؤال چهارگزینه‌ای فارسی همراه با پاسخ صحیح طراحی کن.`;
  return `${head}\n\n---\n${transcript}\n---`;
}

const STOP = new Set(
  'و در به از که این آن را با برای است هم یا اما اگر تا هر یک بر همه چه می‌شود شد شده می‌کند کرد کنیم باید هست بود نیز پس بین خود ما شما من او ها های'.split(' '),
);

function sentences(text: string): string[] {
  return text
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!؟?!\n])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 20);
}
function words(s: string): string[] {
  return s.split(/[\s،,.؛:!؟?()«»"'-]+/).filter((w) => w.length > 2 && !STOP.has(w));
}

/** Offline extractive summarizer (word-frequency scoring). */
export async function generateStudyNotes(text: string, maxPoints = 7): Promise<string> {
  if (provider?.summarize) return provider.summarize(text, { maxPoints });
  const sents = sentences(text);
  if (!sents.length) return 'متن کافی برای ساخت جزوه وجود ندارد.';
  const freq = new Map<string, number>();
  sents.forEach((s) => words(s).forEach((w) => freq.set(w, (freq.get(w) ?? 0) + 1)));
  const scored = sents.map((s, i) => ({
    s,
    i,
    score: words(s).reduce((a, w) => a + (freq.get(w) ?? 0), 0) / Math.sqrt(words(s).length + 1),
  }));
  const top = scored.sort((a, b) => b.score - a.score).slice(0, maxPoints).sort((a, b) => a.i - b.i);
  return `📝 جزوه جلسه\n\n${top.map((t, n) => `${n + 1}. ${t.s}`).join('\n')}`;
}

/** Offline cloze-style quiz generator. */
export async function generateQuiz(text: string, count = 5): Promise<QuizQuestion[]> {
  if (provider?.generateQuiz) return provider.generateQuiz(text, count);
  const sents = sentences(text);
  const vocab = [...new Set(sents.flatMap(words))];
  const out: QuizQuestion[] = [];
  for (const s of sents) {
    if (out.length >= count) break;
    const cands = words(s).filter((w) => w.length > 3);
    if (!cands.length) continue;
    const answer = cands.sort((a, b) => b.length - a.length)[0];
    const distract = vocab.filter((w) => w !== answer && Math.abs(w.length - answer.length) < 3).sort(() => Math.random() - 0.5).slice(0, 3);
    if (distract.length < 3) continue;
    const options = [answer, ...distract].sort(() => Math.random() - 0.5);
    out.push({ question: s.replace(answer, '＿＿＿＿'), answer, options });
  }
  return out;
}
