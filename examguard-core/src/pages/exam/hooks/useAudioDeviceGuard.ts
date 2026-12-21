import { useEffect, useRef, useState } from 'react';

const HEADSET_KEYWORDS = [
  'headphone',
  'headset',
  'earphone',
  'earbud',
  'airpods',
  'buds',
  'bluetooth',
  'hands-free',
  'handsfree',
  'tws',
  'sony wh-',
  'sony wf-',
  'jbl ',
  'bose ',
  'beats',
  'marshall',
  'sennheiser',
  'tai nghe',
];

function isExternalEarphoneDevice(label: string): boolean {
  const lower = String(label || '').toLowerCase();
  if (!lower) return false;
  return HEADSET_KEYWORDS.some((kw) => lower.includes(kw));
}

interface UseAudioDeviceGuardOptions {
  enabled: boolean;
  exemptForAudioExam?: boolean;
  hasAudioListeningQuestions?: boolean;
  onEarphoneDetected?: (devices: string[]) => void;
}

/**
 * Hook phát hiện tai nghe (Bluetooth / USB / Headset) đang kết nối với máy tính thi
 * qua `navigator.mediaDevices.enumerateDevices()` và sự kiện `devicechange`.
 * Tự động miễn trừ nếu đề thi có câu Nghe hiểu (AUDIO_LISTENING).
 */
export function useAudioDeviceGuard({
  enabled,
  exemptForAudioExam = true,
  hasAudioListeningQuestions = false,
  onEarphoneDetected,
}: UseAudioDeviceGuardOptions) {
  const [detectedDevices, setDetectedDevices] = useState<string[]>([]);
  const onDetectedRef = useRef(onEarphoneDetected);
  const lastReportedKeyRef = useRef<string>('');

  useEffect(() => {
    onDetectedRef.current = onEarphoneDetected;
  }, [onEarphoneDetected]);

  const isExempt = exemptForAudioExam && hasAudioListeningQuestions;

  useEffect(() => {
    if (!enabled || isExempt || !navigator.mediaDevices?.enumerateDevices) {
      setDetectedDevices([]);
      return;
    }

    let disposed = false;

    const scanDevices = async () => {
      try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        if (disposed) return;

        const matched = Array.from(
          new Set(
            devices
              .filter((d) => (d.kind === 'audiooutput' || d.kind === 'audioinput') && isExternalEarphoneDevice(d.label))
              .map((d) => d.label.trim())
          )
        );

        setDetectedDevices(matched);
        const key = matched.sort().join('|');
        if (matched.length > 0 && key !== lastReportedKeyRef.current) {
          lastReportedKeyRef.current = key;
          onDetectedRef.current?.(matched);
        } else if (matched.length === 0) {
          lastReportedKeyRef.current = '';
        }
      } catch {
        // Bỏ qua nếu trình duyệt không hỗ trợ enumerateDevices
      }
    };

    scanDevices();
    const intervalId = setInterval(scanDevices, 12000);
    navigator.mediaDevices.addEventListener?.('devicechange', scanDevices);

    return () => {
      disposed = true;
      clearInterval(intervalId);
      navigator.mediaDevices.removeEventListener?.('devicechange', scanDevices);
    };
  }, [enabled, isExempt]);

  return {
    earphoneDetected: !isExempt && detectedDevices.length > 0,
    detectedDevices,
    isExempt,
  };
}
