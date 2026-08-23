import { useCallback, useEffect, useRef, useState } from 'react';

export function useAudioRecorder() {
  const [isRecording, setIsRecording] = useState(false);
  const [duration, setDuration] = useState(0);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [audioBlob, setAudioBlob] = useState<Blob | null>(null);
  const [waveform, setWaveform] = useState<number[]>([]);

  // Tracked in a ref rather than read from `audioUrl` state, so revocation works
  // from cleanup paths that run after the component has already unmounted.
  const objectUrlRef = useRef<string | null>(null);

  const revokePreview = useCallback(() => {
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
  }, []);

  const mediaRecorder = useRef<MediaRecorder | null>(null);
  const audioContext = useRef<AudioContext | null>(null);
  const analyser = useRef<AnalyserNode | null>(null);
  const timer = useRef<number | null>(null);
  const startTime = useRef<number>(0);
  const streamRef = useRef<MediaStream | null>(null);
  const animationFrame = useRef<number | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  
  const peaks = useRef<number[]>([]);
  const lastSampleTime = useRef<number>(0);

  const startRecording = useCallback(async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      
      mediaRecorder.current = new MediaRecorder(stream, { mimeType: 'audio/webm' });
      mediaRecorder.current.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      audioContext.current = new (window.AudioContext || (window as any).webkitAudioContext)();
      const source = audioContext.current.createMediaStreamSource(stream);
      analyser.current = audioContext.current.createAnalyser();
      analyser.current.fftSize = 256;
      source.connect(analyser.current);

      const bufferLength = analyser.current.frequencyBinCount;
      const dataArray = new Uint8Array(bufferLength);
      
      chunksRef.current = [];
      peaks.current = [];
      lastSampleTime.current = Date.now();

      const sampleWaveform = () => {
        analyser.current?.getByteFrequencyData(dataArray);
        
        let sum = 0;
        for (let i = 0; i < bufferLength; i++) {
          sum += dataArray[i];
        }
        const average = sum / bufferLength;
        const normalized = Math.min(1, average / 128); // Normalize 0-1
        
        const now = Date.now();
        // Sample every 50ms for smooth wave
        if (now - lastSampleTime.current > 50) {
           peaks.current.push(normalized);
           // Also update state for live UI
           setWaveform([...peaks.current]);
           lastSampleTime.current = now;
        }

        animationFrame.current = requestAnimationFrame(sampleWaveform);
      };

      mediaRecorder.current.start();
      setIsRecording(true);
      startTime.current = Date.now();
      
      timer.current = window.setInterval(() => {
        setDuration(Date.now() - startTime.current);
      }, 100);
      
      sampleWaveform();

    } catch (err) {
      console.error('Error starting recording:', err);
    }
  }, []);

  const stopRecording = useCallback((): Promise<{ blob: Blob, waveform: number[], durationMs: number }> | null => {
    if (mediaRecorder.current && mediaRecorder.current.state === 'recording') {
      return new Promise((resolve) => {
        mediaRecorder.current!.onstop = () => {
          const blob = new Blob(chunksRef.current, { type: 'audio/webm' });
          // Release the previous preview before minting a new one. An object URL
          // pins its blob in memory for the lifetime of the document, so a session
          // of recording voice notes used to accumulate every take -- audio blobs
          // are large, and nothing ever revoked them.
          revokePreview();
          const url = URL.createObjectURL(blob);
          objectUrlRef.current = url;
          setAudioBlob(blob);
          setAudioUrl(url);
          
          const finalWave = [...peaks.current];
          let compressed = finalWave;
          if (finalWave.length > 512) {
            const step = finalWave.length / 512;
            compressed = [];
            for (let i = 0; i < 512; i++) {
              compressed.push(finalWave[Math.floor(i * step)]);
            }
          }
          setWaveform(compressed);
          setIsRecording(false);
          
          const finalDuration = Date.now() - startTime.current;
          setDuration(finalDuration);

          if (timer.current) clearInterval(timer.current);
          if (animationFrame.current) cancelAnimationFrame(animationFrame.current);
          
          streamRef.current?.getTracks().forEach(track => track.stop());
          
          if (audioContext.current?.state !== 'closed') {
            audioContext.current?.close();
          }

          resolve({ blob, waveform: compressed, durationMs: finalDuration });
        };
        mediaRecorder.current!.stop();
      });
    }
    return null;
  }, []);

  const cancelRecording = useCallback(() => {
    stopRecording();
    revokePreview();
    setAudioUrl(null);
    setAudioBlob(null);
    setDuration(0);
    setWaveform([]);
    peaks.current = [];
  }, [revokePreview, stopRecording]);

  /**
   * Release the last preview URL once the consumer is finished with it.
   *
   * Exposed rather than revoked automatically after `stopRecording`, because the
   * URL is still bound to an <audio src> while the user previews the take. The
   * composer calls this after a successful send.
   */
  const releasePreview = useCallback(() => {
    revokePreview();
    setAudioUrl(null);
    setAudioBlob(null);
  }, [revokePreview]);

  // Final safety net: a component unmounted mid-recording (navigating away while
  // the mic is live) must not leak the URL, the stream, or the AudioContext.
  useEffect(() => () => {
    revokePreview();
    if (timer.current) clearInterval(timer.current);
    if (animationFrame.current) cancelAnimationFrame(animationFrame.current);
    streamRef.current?.getTracks().forEach((track) => track.stop());
    if (audioContext.current && audioContext.current.state !== 'closed') {
      void audioContext.current.close();
    }
  }, [revokePreview]);

  return {
    isRecording,
    duration,
    audioUrl,
    audioBlob,
    waveform,
    startRecording,
    stopRecording,
    cancelRecording,
    releasePreview
  };
}
