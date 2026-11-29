import { NativeModule, requireOptionalNativeModule } from 'expo-modules-core';

declare class FastKdfModule extends NativeModule {
  /** PBKDF2-HMAC-SHA256. Inputs and output are base64; runs off the JS thread. */
  pbkdf2Sha256(passwordB64: string, saltB64: string, iterations: number, length: number): Promise<string>;
}

/** Null in a build made before this module was added — the JS PBKDF2 is the fallback. */
export default requireOptionalNativeModule<FastKdfModule>('FastKdf');
