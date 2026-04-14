'use client';

import type { TransferProgress } from '@/types';
import { formatBytes, formatSpeed, formatTimeRemaining } from '@/lib/utils';
import { useEffect, useRef, useState } from 'react';

interface ProgressBarProps {
  progress: TransferProgress;
  label?: string;
}

export default function ProgressBar({ progress, label }: ProgressBarProps) {
  const [speed, setSpeed] = useState(0);
  const [timeRemaining, setTimeRemaining] = useState<number | null>(null);
  const lastUpdateRef = useRef({ time: 0, bytes: 0 });
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
    lastUpdateRef.current = { time: Date.now(), bytes: 0 };
  }, []);

  useEffect(() => {
    if (!mounted) return;
    
    const now = Date.now();
    const timeDiff = (now - lastUpdateRef.current.time) / 1000;
    const bytesDiff = progress.bytesTransferred - lastUpdateRef.current.bytes;
    
    if (timeDiff > 0.3) {
      const currentSpeed = bytesDiff / timeDiff;
      setSpeed(currentSpeed);
      
      if (currentSpeed > 0) {
        const remaining = (progress.totalBytes - progress.bytesTransferred) / currentSpeed;
        setTimeRemaining(remaining);
      }
      
      lastUpdateRef.current = { time: now, bytes: progress.bytesTransferred };
    }
  }, [progress.bytesTransferred, progress.totalBytes, mounted]);

  const hasChunks = progress.totalChunks && progress.totalChunks > 1;

  return (
    <div className="w-full space-y-3">
      {/* Header */}
      <div className="flex justify-between items-baseline">
        <span className="text-sm text-neutral-500">
          {label || 'Progress'}
          {hasChunks && (
            <span className="ml-1 text-neutral-400">
              (Part {progress.currentChunk}/{progress.totalChunks})
            </span>
          )}
        </span>
        <span className="text-sm font-medium text-neutral-900 tabular-nums">{progress.percentage}%</span>
      </div>
      
      {/* Progress bar */}
      <div className="w-full h-1.5 bg-neutral-100 rounded-full overflow-hidden">
        <div
          className="h-full progress-bar rounded-full"
          style={{ width: `${progress.percentage}%` }}
        />
      </div>
      
      {/* Stats */}
      <div className="flex justify-between items-center text-xs text-neutral-500">
        <span className="tabular-nums">
          {formatBytes(progress.bytesTransferred)} / {formatBytes(progress.totalBytes)}
        </span>
        <div className="flex items-center gap-3">
          {speed > 0 && (
            <span className="tabular-nums">{formatSpeed(speed)}</span>
          )}
          {timeRemaining !== null && timeRemaining > 0 && timeRemaining < 86400 && (
            <span className="tabular-nums">{formatTimeRemaining(timeRemaining)}</span>
          )}
        </div>
      </div>
    </div>
  );
}
