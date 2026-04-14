'use client';

import { useState, useCallback, useEffect, useRef, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import PasswordInput from '@/components/PasswordInput';
import ProgressBar from '@/components/ProgressBar';
import { NotificationContainer } from '@/components/NotificationToast';
import { 
  joinSession, 
  disconnectSocket 
} from '@/lib/socket';
import { WebRTCConnection } from '@/lib/webrtc';
import { isValidShareCode, decodeMetadataFromUrl } from '@/lib/utils';
import type { TransferProgress, TransferStatus, Notification, FilesMetadata } from '@/types';

function ReceivePageContent() {
  const searchParams = useSearchParams();
  const initialCode = searchParams.get('code') || '';
  const encodedMetadata = searchParams.get('m') || '';
  
  const [code, setCode] = useState(initialCode);
  const [password, setPassword] = useState('');
  const [needsPassword, setNeedsPassword] = useState(false);
  const [filesMetadata, setFilesMetadata] = useState<FilesMetadata | null>(null);
  const [status, setStatus] = useState<TransferStatus>('idle');
  const [progress, setProgress] = useState<TransferProgress | null>(null);
  const [notifications, setNotifications] = useState<Notification[]>([]);
  
  const webrtcRef = useRef<WebRTCConnection | null>(null);

  const addNotification = useCallback((type: Notification['type'], message: string) => {
    const notification: Notification = { id: crypto.randomUUID(), type, message };
    setNotifications((prev) => [...prev, notification]);
  }, []);

  const dismissNotification = useCallback((id: string) => {
    setNotifications((prev) => prev.filter((n) => n.id !== id));
  }, []);

  const handleConnect = useCallback(async () => {
    const cleanCode = code.trim().toUpperCase();
    
    if (!isValidShareCode(cleanCode)) {
      addNotification('error', 'Invalid share code format');
      return;
    }
    
    // Try to get metadata from URL first
    let metadata: (FilesMetadata & { requiresPassword?: boolean }) | null = null;
    
    if (encodedMetadata) {
      metadata = decodeMetadataFromUrl(encodedMetadata);
    }
    
    // Check if password is required from URL metadata
    if (metadata?.requiresPassword && !password) {
      setNeedsPassword(true);
      addNotification('info', 'This link is password protected');
      return;
    }
    
    setStatus('connecting');
    
    try {
      // Join session (notifies sender that receiver is ready)
      const result = await joinSession(cleanCode, password || undefined, metadata);
      
      if (!result.success) {
        if (result.error?.toLowerCase().includes('password')) {
          setNeedsPassword(true);
          setStatus('idle');
          addNotification('error', 'Incorrect password');
        } else {
          addNotification('error', result.error || 'Failed to join session');
          setStatus('error');
        }
        return;
      }
      
      // Use metadata from URL or from server response
      const finalMetadata = metadata || result.filesMetadata!;
      if (!finalMetadata) {
        addNotification('error', 'Could not get file information');
        setStatus('error');
        return;
      }
      
      setFilesMetadata(finalMetadata);
      const fileText = finalMetadata.totalCount > 1 ? `${finalMetadata.totalCount} files` : 'file';
      addNotification('info', `Connected! Preparing to receive ${fileText}...`);
      setStatus('transferring');
      
      // Initialize WebRTC for receiving
      const webrtc = new WebRTCConnection({
        sessionCode: cleanCode,
        onProgress: setProgress,
        onComplete: () => {
          setStatus('completed');
          addNotification('success', 'Download completed successfully!');
        },
        onError: (error) => {
          addNotification('error', error.message);
          setStatus('error');
        },
        onConnected: () => {
          addNotification('info', 'P2P connection established');
        },
      });
      
      webrtcRef.current = webrtc;
      await webrtc.prepareToReceive(finalMetadata);
      
    } catch (error) {
      console.error('Connection error:', error);
      addNotification('error', 'Failed to connect');
      setStatus('error');
    }
  }, [code, password, encodedMetadata, addNotification]);

  const handleReset = useCallback(() => {
    webrtcRef.current?.close();
    disconnectSocket();
    setCode('');
    setPassword('');
    setNeedsPassword(false);
    setFilesMetadata(null);
    setStatus('idle');
    setProgress(null);
  }, []);

  // Auto-connect if code is provided in URL (unless password required)
  useEffect(() => {
    if (initialCode && isValidShareCode(initialCode) && status === 'idle' && !needsPassword) {
      // Check if password is required from URL metadata first
      if (encodedMetadata) {
        const metadata = decodeMetadataFromUrl(encodedMetadata);
        if (metadata?.requiresPassword) {
          setNeedsPassword(true);
          return;
        }
      }
      
      // Small delay to let socket connect
      const timer = setTimeout(() => {
        handleConnect();
      }, 500);
      return () => clearTimeout(timer);
    }
  }, []);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      webrtcRef.current?.close();
      disconnectSocket();
    };
  }, []);

  return (
    <main className="min-h-screen flex items-center justify-center px-4 py-8">
      <div className="w-full max-w-md">
        {/* Header */}
        <div className="text-center mb-8">
          <div className="inline-flex items-center gap-1.5 mb-1">
            <span className="text-2xl">🍑💦</span>
            <h1 className="text-2xl font-semibold text-neutral-900 tracking-tight">
              GoonShare
            </h1>
          </div>
          <p className="text-neutral-400 text-sm">
            Receive files
          </p>
        </div>

        {/* Main Card */}
        <div className="card rounded-xl p-6">
          {status === 'idle' && (
            <div className="space-y-5 animate-fade-in">
              <div className="text-center mb-2">
                <p className="text-neutral-600 text-sm">
                  Enter the 8-character share code
                </p>
              </div>

              {/* Code Input */}
              <div>
                <input
                  type="text"
                  value={code}
                  onChange={(e) => setCode(e.target.value.toUpperCase())}
                  placeholder="XXXXXXXX"
                  maxLength={8}
                  className="
                    w-full px-4 py-3.5 bg-neutral-50 border border-neutral-200 rounded-lg
                    text-center text-xl font-mono font-medium tracking-[0.2em]
                    focus:outline-none focus:border-neutral-900
                    uppercase placeholder:text-neutral-300
                  "
                />
              </div>

              {/* Password Input (if needed) */}
              {needsPassword && (
                <div className="animate-fade-in">
                  <PasswordInput
                    value={password}
                    onChange={setPassword}
                    placeholder="Enter password"
                    label="Password Required"
                  />
                </div>
              )}

              {/* Connect Button */}
              <button
                onClick={handleConnect}
                disabled={!code || code.length < 8}
                className="
                  w-full py-3 px-4 btn-primary text-white font-medium rounded-lg
                  disabled:opacity-40 disabled:cursor-not-allowed
                "
              >
                Connect
              </button>
            </div>
          )}

          {status === 'connecting' && (
            <div className="space-y-4 animate-fade-in text-center py-8">
              <div className="inline-flex items-center justify-center w-10 h-10">
                <svg className="w-6 h-6 text-neutral-400 animate-spin" fill="none" viewBox="0 0 24 24">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="2" />
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                </svg>
              </div>
              <p className="text-sm text-neutral-500">
                Connecting...
              </p>
            </div>
          )}

          {status === 'transferring' && (
            <div className="space-y-5 animate-fade-in">
              <div className="text-center py-2">
                <p className="text-sm text-neutral-500 mb-1">Receiving</p>
                {filesMetadata && (
                  <p className="font-medium text-neutral-900 truncate px-4">
                    {filesMetadata.isFolder && filesMetadata.folderName 
                      ? filesMetadata.folderName
                      : filesMetadata.totalCount > 1 
                        ? `${filesMetadata.totalCount} files`
                        : filesMetadata.files[0].name
                    }
                  </p>
                )}
              </div>

              {progress && (
                <ProgressBar progress={progress} label="Downloading" />
              )}
            </div>
          )}

          {status === 'completed' && (
            <div className="space-y-5 animate-fade-in text-center py-6">
              <div className="inline-flex items-center justify-center w-12 h-12 bg-neutral-100 rounded-full">
                <svg className="w-5 h-5 text-neutral-900" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" d="m4.5 12.75 6 6 9-13.5" />
                </svg>
              </div>
              <div>
                <p className="font-medium text-neutral-900">
                  Download Complete
                </p>
                {filesMetadata && (
                  <p className="text-neutral-500 text-sm mt-1">
                    {filesMetadata.totalCount > 1 || filesMetadata.isFolder
                      ? `${filesMetadata.totalCount} files saved`
                      : filesMetadata.files[0].name
                    }
                  </p>
                )}
              </div>
              <button
                onClick={handleReset}
                className="w-full py-3 px-4 btn-primary text-white font-medium rounded-lg"
              >
                Receive More
              </button>
            </div>
          )}

          {status === 'error' && (
            <div className="space-y-5 animate-fade-in text-center py-6">
              <div className="inline-flex items-center justify-center w-12 h-12 bg-neutral-100 rounded-full">
                <svg className="w-5 h-5 text-neutral-900" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6 18 18 6M6 6l12 12" />
                </svg>
              </div>
              <div>
                <p className="font-medium text-neutral-900">
                  Connection Failed
                </p>
                <p className="text-neutral-500 text-sm mt-1">
                  Link may have expired
                </p>
              </div>
              <button
                onClick={handleReset}
                className="w-full py-3 px-4 btn-primary text-white font-medium rounded-lg"
              >
                Try Again
              </button>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="text-center mt-8 space-y-2">
          <a 
            href="/" 
            className="text-neutral-600 hover:text-neutral-900 text-sm transition-colors"
          >
            ← Send a file instead
          </a>
          <p className="text-xs text-neutral-400">Keep this page open during transfer</p>
        </div>
      </div>

      <NotificationContainer 
        notifications={notifications} 
        onDismiss={dismissNotification} 
      />
    </main>
  );
}
function ReceivePageLoading() {
  return (
    <main className="min-h-screen flex items-center justify-center px-4 py-8">
      <div className="w-full max-w-md text-center">
        <div className="inline-flex items-center gap-1.5 mb-4">
          <span className="text-2xl">🍑💦</span>
          <h1 className="text-2xl font-semibold text-neutral-900 tracking-tight">
            GoonShare
          </h1>
        </div>
        <div className="inline-flex items-center justify-center w-10 h-10">
          <svg className="w-6 h-6 text-neutral-400 animate-spin" fill="none" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="2" />
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
          </svg>
        </div>
      </div>
    </main>
  );
}

export default function ReceivePage() {
  return (
    <Suspense fallback={<ReceivePageLoading />}>
      <ReceivePageContent />
    </Suspense>
  );
}