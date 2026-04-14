'use client';

import { useState, useCallback, useEffect, useRef } from 'react';
import FileUpload from '@/components/FileUpload';
import PasswordInput from '@/components/PasswordInput';
import ProgressBar from '@/components/ProgressBar';
import QRCode from '@/components/QRCode';
import { NotificationContainer } from '@/components/NotificationToast';
import { 
  createSession, 
  disconnectSocket,
  onPeerConnected
} from '@/lib/socket';
import { WebRTCConnection } from '@/lib/webrtc';
import { generateShareCode, generateShareUrl, copyToClipboard, formatBytes } from '@/lib/utils';
import type { TransferProgress, TransferStatus, Notification, FilesMetadata, FileWithPath } from '@/types';
import JSZip from 'jszip';

// Prepared file data
interface PreparedData {
  blob: Blob;
  fileName: string;
  isZip: boolean;
}

export default function Home() {
  const [files, setFiles] = useState<FileWithPath[]>([]);
  const [filesMetadata, setFilesMetadata] = useState<FilesMetadata | null>(null);
  const [password, setPassword] = useState('');
  const [shareCode, setShareCode] = useState('');
  const [shareUrl, setShareUrl] = useState('');
  const [status, setStatus] = useState<TransferStatus>('idle');
  const [progress, setProgress] = useState<TransferProgress | null>(null);
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [showQR, setShowQR] = useState(false);
  const [preparedData, setPreparedData] = useState<PreparedData | null>(null);
  
  const webrtcRef = useRef<WebRTCConnection | null>(null);

  const addNotification = useCallback((type: Notification['type'], message: string) => {
    const notification: Notification = { id: crypto.randomUUID(), type, message };
    setNotifications((prev) => [...prev, notification]);
  }, []);

  const dismissNotification = useCallback((id: string) => {
    setNotifications((prev) => prev.filter((n) => n.id !== id));
  }, []);

  const handleFilesSelect = useCallback((selectedFiles: FileWithPath[]) => {
    setFiles(selectedFiles);
    
    if (selectedFiles.length === 0) {
      setFilesMetadata(null);
      return;
    }
    
    // Calculate metadata
    const totalSize = selectedFiles.reduce((sum, f) => sum + f.size, 0);
    const isFolder = selectedFiles.some(f => f.relativePath?.includes('/'));
    const folderName = isFolder && selectedFiles[0].relativePath 
      ? selectedFiles[0].relativePath.split('/')[0] 
      : undefined;
    
    const metadata: FilesMetadata = {
      files: selectedFiles.map(f => ({
        name: f.name,
        size: f.size,
        type: f.type,
        relativePath: f.relativePath,
      })),
      totalSize,
      totalCount: selectedFiles.length,
      isFolder,
      folderName,
    };
    
    setFilesMetadata(metadata);
    
    // Reset state when new files are selected
    setShareCode('');
    setShareUrl('');
    setStatus('idle');
    setProgress(null);
    setPreparedData(null);
  }, []);

  // Prepare files (create ZIP if needed)
  const prepareFiles = useCallback(async (): Promise<PreparedData | null> => {
    if (!filesMetadata || files.length === 0) return null;
    
    let blob: Blob;
    let fileName: string;
    let isZip = false;
    const totalSize = filesMetadata.totalSize;
    
    if (files.length > 1 || filesMetadata.isFolder) {
      // Create ZIP for multiple files or folder
      isZip = true;
      const zip = new JSZip();
      
      for (const file of files) {
        const path = file.relativePath || file.name;
        zip.file(path, file);
      }
      
      blob = await zip.generateAsync({
        type: 'blob',
        compression: 'DEFLATE',
        compressionOptions: { level: 6 }
      }, (metadata) => {
        const percent = Math.round(metadata.percent);
        setProgress({
          bytesTransferred: Math.round((percent / 100) * totalSize),
          totalBytes: totalSize,
          percentage: percent,
          currentFile: 'Creating archive...',
          currentFileIndex: 0,
          totalFiles: files.length,
        });
      });
      
      fileName = (filesMetadata.folderName || 'files') + '.zip';
    } else {
      // Single file - show quick progress
      setProgress({
        bytesTransferred: totalSize,
        totalBytes: totalSize,
        percentage: 100,
        currentFile: files[0].name,
        currentFileIndex: 0,
        totalFiles: 1,
      });
      blob = files[0];
      fileName = files[0].name;
    }
    
    return { blob, fileName, isZip };
  }, [files, filesMetadata]);

  const handleGenerateLink = useCallback(async () => {
    if (!filesMetadata || files.length === 0) return;
    
    // Step 1: Prepare files first (ZIP if needed)
    setStatus('preparing');
    setProgress({
      bytesTransferred: 0,
      totalBytes: filesMetadata.totalSize,
      percentage: 0,
      currentFile: files.length > 1 || filesMetadata.isFolder ? 'Creating archive...' : files[0].name,
      totalFiles: files.length,
    });
    
    const prepared = await prepareFiles();
    if (!prepared) {
      setStatus('error');
      addNotification('error', 'Failed to prepare files');
      return;
    }
    
    setPreparedData(prepared);
    
    // Step 2: Generate share link with metadata encoded in URL (include password flag)
    const code = generateShareCode();
    setShareCode(code);
    setShareUrl(generateShareUrl(code, filesMetadata, !!password));
    setStatus('waiting');
    setProgress(null);
    
    // Connect to signaling (no need to store session on server anymore)
    await createSession(code, filesMetadata, password || undefined);
    
    // Setup peer-connected listener AFTER session is created
    const cleanupPeerListener = onPeerConnected(code, async ({ peerId }: { peerId: string }) => {
      if (files.length === 0 || !filesMetadata || !prepared) return;
      
      console.log('Peer connected:', peerId);
      addNotification('info', 'Receiver connected! Starting transfer...');
      setStatus('transferring');
      
      // Reset progress for actual transfer (preparation is done)
      setProgress({
        bytesTransferred: 0,
        totalBytes: prepared.blob.size,
        percentage: 0,
        currentFile: prepared.isZip ? 'Sending archive...' : prepared.fileName,
        totalFiles: files.length,
      });
      
      // Initialize WebRTC for sending with pre-prepared data
      const webrtc = new WebRTCConnection({
        sessionCode: code,
        onProgress: setProgress,
        onComplete: () => {
          setStatus('completed');
          addNotification('success', 'Files sent successfully!');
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
      // Small delay to ensure receiver has set up their signaling listener
      await new Promise(resolve => setTimeout(resolve, 500));
      // Pass the pre-prepared blob
      await webrtc.initiateSend(files, filesMetadata, peerId, prepared);
    });
    
    addNotification('success', 'Ready! Waiting for receiver...');
  }, [files, filesMetadata, password, addNotification, prepareFiles]);

  const handleCopyLink = useCallback(async () => {
    if (!shareUrl) return;
    
    const success = await copyToClipboard(shareUrl);
    if (success) {
      addNotification('success', 'Link copied to clipboard!');
    } else {
      addNotification('error', 'Failed to copy link');
    }
  }, [shareUrl, addNotification]);

  const handleCopyCode = useCallback(async () => {
    if (!shareCode) return;
    
    const success = await copyToClipboard(shareCode);
    if (success) {
      addNotification('success', 'Code copied to clipboard!');
    } else {
      addNotification('error', 'Failed to copy code');
    }
  }, [shareCode, addNotification]);

  const handleReset = useCallback(() => {
    webrtcRef.current?.close();
    disconnectSocket();
    setFiles([]);
    setFilesMetadata(null);
    setPassword('');
    setShareCode('');
    setShareUrl('');
    setStatus('idle');
    setProgress(null);
    setPreparedData(null);
    setShowQR(false);
  }, []);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      webrtcRef.current?.close();
      disconnectSocket();
    };
  }, []);

  // Helper to display file info
  const getFileDisplayInfo = () => {
    if (!filesMetadata) return { title: '', subtitle: '' };
    
    if (filesMetadata.isFolder && filesMetadata.folderName) {
      return {
        title: filesMetadata.folderName,
        subtitle: `${filesMetadata.totalCount} files • ${formatBytes(filesMetadata.totalSize)}`,
        icon: 'folder',
      };
    } else if (filesMetadata.totalCount > 1) {
      return {
        title: `${filesMetadata.totalCount} files`,
        subtitle: formatBytes(filesMetadata.totalSize),
        icon: 'files',
      };
    } else {
      return {
        title: filesMetadata.files[0].name,
        subtitle: formatBytes(filesMetadata.totalSize),
        icon: 'file',
      };
    }
  };

  const fileInfo = getFileDisplayInfo();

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
            Peer-to-peer file sharing
          </p>
        </div>

        {/* Main Card */}
        <div className="card rounded-xl p-6">
          {status === 'idle' && (
            <div className="space-y-5 animate-fade-in">
              {/* File Upload */}
              <FileUpload onFilesSelect={handleFilesSelect} />
              
              {files.length > 0 && (
                <div className="space-y-4 animate-slide-up">
                  {/* Password Input */}
                  <PasswordInput
                    value={password}
                    onChange={setPassword}
                    placeholder="Optional password"
                    label="Password Protection"
                  />
                  
                  {/* Generate Link Button */}
                  <button
                    onClick={handleGenerateLink}
                    className="w-full py-3 px-4 btn-primary text-white font-medium rounded-lg"
                  >
                    Generate Link
                  </button>
                </div>
              )}
            </div>
          )}

          {status === 'preparing' && (
            <div className="space-y-5 animate-fade-in">
              <div className="text-center py-2">
                <div className="inline-flex items-center justify-center w-10 h-10 mb-3">
                  <svg className="w-6 h-6 text-neutral-400 animate-spin" fill="none" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="2" />
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                  </svg>
                </div>
                <p className="text-sm text-neutral-600">
                  {files.length > 1 || filesMetadata?.isFolder ? 'Creating archive...' : 'Preparing...'}
                </p>
              </div>

              {progress && (
                <ProgressBar progress={progress} label="Preparing" />
              )}
            </div>
          )}

          {status === 'waiting' && (
            <div className="space-y-5 animate-fade-in">
              {/* File Info */}
              <div className="text-center pb-4 border-b border-neutral-100">
                <p className="font-medium text-neutral-900 truncate">{fileInfo.title}</p>
                <p className="text-neutral-500 text-sm mt-0.5">{fileInfo.subtitle}</p>
              </div>
              
              {/* Share Code */}
              <div className="bg-neutral-50 rounded-lg p-4 text-center">
                <p className="text-xs text-neutral-500 uppercase tracking-wider mb-2">Share Code</p>
                <div className="flex items-center justify-center gap-2">
                  <span className="text-xl font-mono font-semibold tracking-widest text-neutral-900">
                    {shareCode}
                  </span>
                  <button
                    onClick={handleCopyCode}
                    className="p-1.5 hover:bg-neutral-200 rounded transition-colors"
                    title="Copy code"
                  >
                    <svg className="w-4 h-4 text-neutral-500" fill="none" stroke="currentColor" strokeWidth="1.5" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M15.666 3.888A2.25 2.25 0 0 0 13.5 2.25h-3c-1.03 0-1.9.693-2.166 1.638m7.332 0c.055.194.084.4.084.612v0a.75.75 0 0 1-.75.75H9.75a.75.75 0 0 1-.75-.75v0c0-.212.03-.418.084-.612m7.332 0c.646.049 1.288.11 1.927.184 1.1.128 1.907 1.077 1.907 2.185V19.5a2.25 2.25 0 0 1-2.25 2.25H6.75A2.25 2.25 0 0 1 4.5 19.5V6.257c0-1.108.806-2.057 1.907-2.185a48.208 48.208 0 0 1 1.927-.184" />
                    </svg>
                  </button>
                </div>
              </div>
              
              {/* Share Link */}
              <div>
                <p className="text-xs text-neutral-500 uppercase tracking-wider mb-2">Or share link</p>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={shareUrl}
                    readOnly
                    className="flex-1 px-3 py-2 bg-neutral-50 border border-neutral-200 rounded-lg text-sm text-neutral-600 truncate"
                  />
                  <button
                    onClick={handleCopyLink}
                    className="px-3 py-2 bg-neutral-900 hover:bg-neutral-800 text-white rounded-lg transition-colors"
                    title="Copy link"
                  >
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="1.5" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M15.666 3.888A2.25 2.25 0 0 0 13.5 2.25h-3c-1.03 0-1.9.693-2.166 1.638m7.332 0c.055.194.084.4.084.612v0a.75.75 0 0 1-.75.75H9.75a.75.75 0 0 1-.75-.75v0c0-.212.03-.418.084-.612m7.332 0c.646.049 1.288.11 1.927.184 1.1.128 1.907 1.077 1.907 2.185V19.5a2.25 2.25 0 0 1-2.25 2.25H6.75A2.25 2.25 0 0 1 4.5 19.5V6.257c0-1.108.806-2.057 1.907-2.185a48.208 48.208 0 0 1 1.927-.184" />
                    </svg>
                  </button>
                </div>
              </div>
              
              {/* QR Code Toggle */}
              <div className="text-center">
                <button
                  onClick={() => setShowQR(!showQR)}
                  className="text-neutral-500 hover:text-neutral-900 text-sm inline-flex items-center gap-1.5 transition-colors"
                >
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="1.5" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 4.875c0-.621.504-1.125 1.125-1.125h4.5c.621 0 1.125.504 1.125 1.125v4.5c0 .621-.504 1.125-1.125 1.125h-4.5A1.125 1.125 0 0 1 3.75 9.375v-4.5ZM3.75 14.625c0-.621.504-1.125 1.125-1.125h4.5c.621 0 1.125.504 1.125 1.125v4.5c0 .621-.504 1.125-1.125 1.125h-4.5a1.125 1.125 0 0 1-1.125-1.125v-4.5ZM13.5 4.875c0-.621.504-1.125 1.125-1.125h4.5c.621 0 1.125.504 1.125 1.125v4.5c0 .621-.504 1.125-1.125 1.125h-4.5A1.125 1.125 0 0 1 13.5 9.375v-4.5Z" />
                    <path strokeLinecap="round" strokeLinejoin="round" d="M6.75 6.75h.75v.75h-.75v-.75ZM6.75 16.5h.75v.75h-.75v-.75ZM16.5 6.75h.75v.75h-.75v-.75ZM13.5 13.5h.75v.75h-.75v-.75ZM13.5 19.5h.75v.75h-.75v-.75ZM19.5 13.5h.75v.75h-.75v-.75ZM19.5 19.5h.75v.75h-.75v-.75ZM16.5 16.5h.75v.75h-.75v-.75Z" />
                  </svg>
                  {showQR ? 'Hide QR' : 'Show QR'}
                </button>
                
                {showQR && (
                  <div className="mt-4 flex justify-center animate-fade-in">
                    <div className="p-3 bg-white rounded-lg border border-neutral-200">
                      <QRCode value={shareUrl} size={140} />
                    </div>
                  </div>
                )}
              </div>
              
              {/* Waiting Indicator */}
              <div className="flex items-center justify-center gap-2 py-2 text-neutral-500">
                <div className="w-1.5 h-1.5 bg-neutral-400 rounded-full animate-pulse-dot" />
                <span className="text-sm">Waiting for receiver</span>
              </div>
              
              {/* Cancel Button */}
              <button
                onClick={handleReset}
                className="w-full py-2.5 px-4 btn-secondary rounded-lg text-sm"
              >
                Cancel
              </button>
            </div>
          )}

          {status === 'transferring' && (
            <div className="space-y-5 animate-fade-in">
              <div className="text-center py-2">
                <p className="text-sm text-neutral-500 mb-1">Sending</p>
                <p className="font-medium text-neutral-900 truncate px-4">
                  {progress?.currentFile || fileInfo.title}
                </p>
              </div>

              {progress && (
                <ProgressBar progress={progress} label="Uploading" />
              )}
            </div>
          )}

          {status === 'completed' && (
            <div className="space-y-5 animate-fade-in">
              {/* Success Header */}
              <div className="text-center py-4">
                <div className="inline-flex items-center justify-center w-12 h-12 bg-neutral-100 rounded-full mb-3">
                  <svg className="w-5 h-5 text-neutral-900" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" d="m4.5 12.75 6 6 9-13.5" />
                  </svg>
                </div>
                <p className="font-medium text-neutral-900">
                  Transfer Complete
                </p>
                <p className="text-neutral-500 text-sm mt-1">
                  {filesMetadata && filesMetadata.totalCount > 1 
                    ? `${filesMetadata.totalCount} files sent`
                    : 'File sent successfully'
                  }
                </p>
              </div>

              {/* Share Code - still available for sharing with others */}
              <div className="bg-neutral-50 rounded-lg p-4 text-center">
                <p className="text-xs text-neutral-500 uppercase tracking-wider mb-2">Share with others</p>
                <div className="flex items-center justify-center gap-2">
                  <span className="text-xl font-mono font-semibold tracking-widest text-neutral-900">
                    {shareCode}
                  </span>
                  <button
                    onClick={handleCopyCode}
                    className="p-1.5 hover:bg-neutral-200 rounded transition-colors"
                    title="Copy code"
                  >
                    <svg className="w-4 h-4 text-neutral-500" fill="none" stroke="currentColor" strokeWidth="1.5" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M15.666 3.888A2.25 2.25 0 0 0 13.5 2.25h-3c-1.03 0-1.9.693-2.166 1.638m7.332 0c.055.194.084.4.084.612v0a.75.75 0 0 1-.75.75H9.75a.75.75 0 0 1-.75-.75v0c0-.212.03-.418.084-.612m7.332 0c.646.049 1.288.11 1.927.184 1.1.128 1.907 1.077 1.907 2.185V19.5a2.25 2.25 0 0 1-2.25 2.25H6.75A2.25 2.25 0 0 1 4.5 19.5V6.257c0-1.108.806-2.057 1.907-2.185a48.208 48.208 0 0 1 1.927-.184" />
                    </svg>
                  </button>
                </div>
              </div>

              {/* Share Link */}
              <div>
                <p className="text-xs text-neutral-500 uppercase tracking-wider mb-2">Or share link</p>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={shareUrl}
                    readOnly
                    className="flex-1 px-3 py-2 bg-neutral-50 border border-neutral-200 rounded-lg text-sm text-neutral-600 truncate"
                  />
                  <button
                    onClick={handleCopyLink}
                    className="px-3 py-2 bg-neutral-900 hover:bg-neutral-800 text-white rounded-lg transition-colors"
                    title="Copy link"
                  >
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="1.5" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M15.666 3.888A2.25 2.25 0 0 0 13.5 2.25h-3c-1.03 0-1.9.693-2.166 1.638m7.332 0c.055.194.084.4.084.612v0a.75.75 0 0 1-.75.75H9.75a.75.75 0 0 1-.75-.75v0c0-.212.03-.418.084-.612m7.332 0c.646.049 1.288.11 1.927.184 1.1.128 1.907 1.077 1.907 2.185V19.5a2.25 2.25 0 0 1-2.25 2.25H6.75A2.25 2.25 0 0 1 4.5 19.5V6.257c0-1.108.806-2.057 1.907-2.185a48.208 48.208 0 0 1 1.927-.184" />
                    </svg>
                  </button>
                </div>
              </div>

              {/* QR Code Toggle */}
              <div className="text-center">
                <button
                  onClick={() => setShowQR(!showQR)}
                  className="text-neutral-500 hover:text-neutral-900 text-sm inline-flex items-center gap-1.5 transition-colors"
                >
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="1.5" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 4.875c0-.621.504-1.125 1.125-1.125h4.5c.621 0 1.125.504 1.125 1.125v4.5c0 .621-.504 1.125-1.125 1.125h-4.5A1.125 1.125 0 0 1 3.75 9.375v-4.5ZM3.75 14.625c0-.621.504-1.125 1.125-1.125h4.5c.621 0 1.125.504 1.125 1.125v4.5c0 .621-.504 1.125-1.125 1.125h-4.5a1.125 1.125 0 0 1-1.125-1.125v-4.5ZM13.5 4.875c0-.621.504-1.125 1.125-1.125h4.5c.621 0 1.125.504 1.125 1.125v4.5c0 .621-.504 1.125-1.125 1.125h-4.5A1.125 1.125 0 0 1 13.5 9.375v-4.5Z" />
                    <path strokeLinecap="round" strokeLinejoin="round" d="M6.75 6.75h.75v.75h-.75v-.75ZM6.75 16.5h.75v.75h-.75v-.75ZM16.5 6.75h.75v.75h-.75v-.75ZM13.5 13.5h.75v.75h-.75v-.75ZM13.5 19.5h.75v.75h-.75v-.75ZM19.5 13.5h.75v.75h-.75v-.75ZM19.5 19.5h.75v.75h-.75v-.75ZM16.5 16.5h.75v.75h-.75v-.75Z" />
                  </svg>
                  {showQR ? 'Hide QR' : 'Show QR'}
                </button>
                
                {showQR && (
                  <div className="mt-4 flex justify-center animate-fade-in">
                    <div className="p-3 bg-white rounded-lg border border-neutral-200">
                      <QRCode value={shareUrl} size={140} />
                    </div>
                  </div>
                )}
              </div>

              {/* Note about keeping page open */}
              <p className="text-xs text-neutral-400 text-center">
                Keep this page open to share with more people
              </p>

              {/* Share More Button */}
              <button
                onClick={handleReset}
                className="w-full py-2.5 px-4 btn-secondary rounded-lg text-sm"
              >
                Share Different Files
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
                  Transfer Failed
                </p>
                <p className="text-neutral-500 text-sm mt-1">
                  Connection lost. Please try again.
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
            href="/receive" 
            className="text-neutral-600 hover:text-neutral-900 text-sm transition-colors"
          >
            Receiving a file? →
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
