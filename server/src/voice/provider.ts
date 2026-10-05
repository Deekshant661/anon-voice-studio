export interface Voice { id: string; name: string; description: string; sampleUrl?: string }

export interface VoiceProvider {
  id: string; // "seedvc" | "elevenlabs" | "dsp"
  anonymous: boolean; // false => UI must label "light disguise - not anonymous"
  creditsPerMinute?: number; // paid providers: rough cost of converting one minute of input
  listVoices(): Promise<Voice[]>;
  convert(inputWav: string, voiceId: string, outWav: string): Promise<void>;
}
