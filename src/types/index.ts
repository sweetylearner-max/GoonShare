// TypeScript interfaces for GoonShare

export interface FileMetadata {
  name: string;
  size: number;
  type: string;
  relativePath?: string; // For folder uploads, stores the relative path
}

export interface FilesMetadata {
  files: FileMetadata[];
  totalSize: number;
  totalCount: number;
  isFolder?: boolean;
  folderName?: string;
}

export interface ShareSession {
  code: string;
  password?: string;
  senderSocketId: string;
  filesMetadata?: FilesMetadata;
  createdAt: number;
  expiresAt?: number;
}

export interface TransferProgress {
  bytesTransferred: number;
  totalBytes: number;
  percentage: number;
  currentFile?: string;
  currentFileIndex?: number;
  totalFiles?: number;
  // Large file chunking
  currentChunk?: number;
  totalChunks?: number;
  chunkBytesTransferred?: number;
  chunkTotalBytes?: number;
}

export interface SignalingMessage {
  type: 'offer' | 'answer' | 'ice-candidate';
  payload: RTCSessionDescriptionInit | RTCIceCandidateInit;
  from: string;
  to: string;
}

export interface SocketEvents {
  // Client to Server
  'create-session': (data: { code: string; password?: string; filesMetadata: FilesMetadata }) => void;
  'join-session': (data: { code: string; password?: string }) => void;
  'signal': (data: SignalingMessage) => void;
  'transfer-complete': (data: { code: string }) => void;
  
  // Server to Client
  'session-created': (data: { code: string }) => void;
  'session-joined': (data: { code: string; filesMetadata: FilesMetadata }) => void;
  'session-error': (data: { message: string }) => void;
  'peer-connected': (data: { peerId: string }) => void;
  'peer-disconnected': (data: { peerId: string }) => void;
  'signal-received': (data: SignalingMessage) => void;
}

export type TransferStatus = 
  | 'idle'
  | 'preparing'
  | 'waiting'
  | 'connecting'
  | 'transferring'
  | 'completed'
  | 'error';

export interface Notification {
  id: string;
  type: 'info' | 'success' | 'error';
  message: string;
}

export interface FileWithPath extends File {
  relativePath?: string;
}
