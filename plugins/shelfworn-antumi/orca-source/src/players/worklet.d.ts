// The audio thread's own globals, which TypeScript's page types leave out.
declare class AudioWorkletProcessor {
  readonly port: MessagePort
}
declare const sampleRate: number
declare const currentTime: number
declare function registerProcessor(name: string, processor: new (options: any) => AudioWorkletProcessor): void
