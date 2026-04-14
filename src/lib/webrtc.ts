'use client';

import { sendSignal, onSignalReceived, getSocketId } from './socket';
import type { FilesMetadata, TransferProgress, FileWithPath } from '@/types';

// Optimized chunk size for WebRTC transfers (64KB)
const CHUNK_SIZE = 65536;
// Higher buffer threshold for better throughput
const BUFFER_THRESHOLD = CHUNK_SIZE * 16;
// Progress update throttle (ms)
const PROGRESS_THROTTLE = 50;

// Large file splitting: 500MB per part
const LARGE_FILE_CHUNK_SIZE = 500 * 1024 * 1024; // 500MB

interface WebRTCConfig {
  sessionCode: string;
  onProgress?: (progress: TransferProgress) => void;
  onComplete?: () => void;
  onError?: (error: Error) => void;
  onConnected?: () => void;
}

const rtcConfig: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
    { urls: 'stun:stun3.l.google.com:19302' },
    { urls: 'stun:stun.services.mozilla.com' },
  ],
  iceCandidatePoolSize: 10,
};

// Transfer metadata sent before file data
interface TransferHeader {
  actualSize: number;
  isZip: boolean;
  fileName: string;
  // Large file chunking
  totalChunks: number;
  currentChunk: number;
  chunkSize: number;
  originalFileSize: number;
}

export class WebRTCConnection {
  private peerConnection: RTCPeerConnection | null = null;
  private dataChannel: RTCDataChannel | null = null;
  private config: WebRTCConfig;
  private sessionCode: string;
  private targetPeerId: string | null = null;
  private signalCleanup: (() => void) | null = null;
  
  // For sending
  private filesToSend: FileWithPath[] = [];
  private filesMetadata: FilesMetadata | null = null;
  private preparedBlob: Blob | null = null;
  private preparedFileName: string | null = null;
  private isZip = false;
  
  // For receiving
  private receivedChunks: ArrayBuffer[] = [];
  private receivedSize = 0;
  private expectedMetadata: FilesMetadata | null = null;
  private transferHeader: TransferHeader | null = null;
  private headerReceived = false;
  
  // Large file chunking - receiver
  private fileChunks: Blob[] = []; // Stores reassembled 500MB parts
  private currentChunkData: ArrayBuffer[] = []; // Current 500MB part being received
  private currentChunkSize = 0;
  private totalChunksExpected = 1;
  private chunksReceived = 0;
  private originalFileName = '';
  private originalFileSize = 0;
  
  // Progress throttling
  private lastProgressUpdate = 0;
  
  // ICE candidate queue (for candidates that arrive before remote description)
  private pendingIceCandidates: RTCIceCandidateInit[] = [];

  constructor(config: WebRTCConfig) {
    this.config = config;
    this.sessionCode = config.sessionCode;
  }

  private setupPeerConnection(): void {
    this.peerConnection = new RTCPeerConnection(rtcConfig);
    
    this.peerConnection.onicecandidate = (event) => {
      if (event.candidate && this.targetPeerId) {
        sendSignal({
          type: 'ice-candidate',
          payload: event.candidate.toJSON(),
          to: this.targetPeerId,
        });
      }
    };

    this.peerConnection.onconnectionstatechange = () => {
      const state = this.peerConnection?.connectionState;
      console.log('Connection state:', state);
      if (state === 'connected') {
        this.config.onConnected?.();
      } else if (state === 'failed' || state === 'disconnected') {
        this.config.onError?.(new Error('Connection failed'));
      }
    };
  }

  // Sender methods
  async initiateSend(
    files: FileWithPath[], 
    metadata: FilesMetadata, 
    targetPeerId: string,
    preparedData?: { blob: Blob; fileName: string; isZip: boolean }
  ): Promise<void> {
    this.filesToSend = files;
    this.filesMetadata = metadata;
    this.targetPeerId = targetPeerId;
    
    // Use pre-prepared blob if provided
    if (preparedData) {
      this.preparedBlob = preparedData.blob;
      this.preparedFileName = preparedData.fileName;
      this.isZip = preparedData.isZip;
    }
    
    console.log('Initiating send to peer:', targetPeerId);
    
    this.setupPeerConnection();
    this.setupSignalingListener();
    
    // Create optimized data channel
    this.dataChannel = this.peerConnection!.createDataChannel('fileTransfer', {
      ordered: true,
      maxRetransmits: 30,
    });
    
    this.setupDataChannelForSending();
    
    // Create and send offer
    const offer = await this.peerConnection!.createOffer();
    await this.peerConnection!.setLocalDescription(offer);
    
    console.log('Sending offer to peer');
    sendSignal({
      type: 'offer',
      payload: offer,
      to: targetPeerId,
    });
  }

  private setupDataChannelForSending(): void {
    if (!this.dataChannel) return;
    
    this.dataChannel.binaryType = 'arraybuffer';
    
    this.dataChannel.onopen = () => {
      console.log('Data channel opened, starting file transfer');
      this.sendFiles();
    };
    
    this.dataChannel.onerror = (error) => {
      console.error('Data channel error:', error);
      this.config.onError?.(new Error('Data channel error: ' + error));
    };
  }

  private async sendFiles(): Promise<void> {
    if (!this.filesToSend.length || !this.dataChannel || !this.filesMetadata) return;
    
    let blobToSend: Blob;
    let fileName: string;
    let isZip = false;
    
    // Use pre-prepared blob if available
    if (this.preparedBlob && this.preparedFileName) {
      blobToSend = this.preparedBlob;
      fileName = this.preparedFileName;
      isZip = this.isZip;
      console.log('Using pre-prepared blob:', fileName, blobToSend.size);
    } else if (this.filesToSend.length > 1 || this.filesMetadata.isFolder) {
      // Fallback: create zip on-the-fly (shouldn't happen with new flow)
      isZip = true;
      const JSZipModule = await import('jszip');
      const zip = new JSZipModule.default();
      
      // Add all files to the zip
      for (const file of this.filesToSend) {
        const path = file.relativePath || file.name;
        zip.file(path, file);
      }
      
      this.config.onProgress?.({
        bytesTransferred: 0,
        totalBytes: 100,
        percentage: 0,
        currentFile: 'Creating archive...',
        currentFileIndex: 0,
        totalFiles: this.filesToSend.length,
      });
      
      // Generate the zip as a blob
      blobToSend = await zip.generateAsync({ 
        type: 'blob',
        compression: 'DEFLATE',
        compressionOptions: { level: 6 }
      }, (metadata) => {
        this.config.onProgress?.({
          bytesTransferred: 0,
          totalBytes: 100,
          percentage: Math.round(metadata.percent / 2),
          currentFile: 'Creating archive...',
          currentFileIndex: 0,
          totalFiles: this.filesToSend.length,
        });
      });
      
      fileName = (this.filesMetadata.folderName || 'files') + '.zip';
    } else {
      // Single file - send directly
      blobToSend = this.filesToSend[0];
      fileName = this.filesToSend[0].name;
    }
    
    const originalFileSize = blobToSend.size;
    
    // Check if we need to split the file into chunks
    if (originalFileSize > LARGE_FILE_CHUNK_SIZE) {
      await this.sendLargeFile(blobToSend, fileName, isZip, originalFileSize);
    } else {
      await this.sendSmallFile(blobToSend, fileName, isZip, originalFileSize);
    }
    
    this.config.onComplete?.();
  }

  // Send files smaller than 500MB (original behavior)
  private async sendSmallFile(blob: Blob, fileName: string, isZip: boolean, originalFileSize: number): Promise<void> {
    // Send header first (as JSON string)
    const header: TransferHeader = {
      actualSize: blob.size,
      isZip,
      fileName,
      totalChunks: 1,
      currentChunk: 0,
      chunkSize: blob.size,
      originalFileSize,
    };
    
    console.log('Sending transfer header:', header);
    this.dataChannel!.send(JSON.stringify(header));
    
    // Small delay to ensure header is processed
    await new Promise(resolve => setTimeout(resolve, 100));
    
    // Send the file
    const totalSize = blob.size;
    await this.sendSingleFile(blob, totalSize, (sent) => {
      this.config.onProgress?.({
        bytesTransferred: sent,
        totalBytes: totalSize,
        percentage: Math.round((sent / totalSize) * 100),
        currentFile: isZip ? 'Sending archive...' : fileName,
        currentFileIndex: this.filesToSend.length,
        totalFiles: this.filesToSend.length,
        currentChunk: 1,
        totalChunks: 1,
      });
    });
    
    // Send end signal
    console.log('Sending end signal');
    this.dataChannel!.send(new ArrayBuffer(0));
  }

  // Send files larger than 500MB in chunks
  private async sendLargeFile(blob: Blob, fileName: string, isZip: boolean, originalFileSize: number): Promise<void> {
    const totalChunks = Math.ceil(originalFileSize / LARGE_FILE_CHUNK_SIZE);
    console.log(`Large file detected. Splitting into ${totalChunks} chunks of ${LARGE_FILE_CHUNK_SIZE / 1024 / 1024}MB`);
    
    for (let chunkIndex = 0; chunkIndex < totalChunks; chunkIndex++) {
      const start = chunkIndex * LARGE_FILE_CHUNK_SIZE;
      const end = Math.min(start + LARGE_FILE_CHUNK_SIZE, originalFileSize);
      const chunkBlob = blob.slice(start, end);
      const chunkSize = chunkBlob.size;
      
      // Send header for this chunk
      const header: TransferHeader = {
        actualSize: chunkSize,
        isZip,
        fileName,
        totalChunks,
        currentChunk: chunkIndex,
        chunkSize,
        originalFileSize,
      };
      
      console.log(`Sending chunk ${chunkIndex + 1}/${totalChunks}, size: ${chunkSize}`);
      this.dataChannel!.send(JSON.stringify(header));
      
      // Small delay to ensure header is processed
      await new Promise(resolve => setTimeout(resolve, 100));
      
      // Send the chunk
      const bytesBeforeThisChunk = chunkIndex * LARGE_FILE_CHUNK_SIZE;
      await this.sendSingleFile(chunkBlob, chunkSize, (sentInChunk) => {
        const totalSent = bytesBeforeThisChunk + sentInChunk;
        this.config.onProgress?.({
          bytesTransferred: totalSent,
          totalBytes: originalFileSize,
          percentage: Math.round((totalSent / originalFileSize) * 100),
          currentFile: isZip ? 'Sending archive...' : fileName,
          currentFileIndex: this.filesToSend.length,
          totalFiles: this.filesToSend.length,
          currentChunk: chunkIndex + 1,
          totalChunks,
          chunkBytesTransferred: sentInChunk,
          chunkTotalBytes: chunkSize,
        });
      });
      
      // Send end signal for this chunk
      console.log(`Chunk ${chunkIndex + 1}/${totalChunks} complete`);
      this.dataChannel!.send(new ArrayBuffer(0));
      
      // Small delay between chunks
      if (chunkIndex < totalChunks - 1) {
        await new Promise(resolve => setTimeout(resolve, 200));
      }
    }
  }

  private sendSingleFile(file: Blob, totalSize: number, onProgress: (sent: number) => void): Promise<void> {
    return new Promise((resolve, reject) => {
      if (!this.dataChannel) {
        reject(new Error('No data channel'));
        return;
      }
      
      let offset = 0;
      let lastProgressUpdate = 0;
      
      const sendChunks = async () => {
        while (offset < file.size) {
          if (!this.dataChannel || this.dataChannel.readyState !== 'open') {
            reject(new Error('Data channel not open'));
            return;
          }
          
          // Wait if buffer is full
          while (this.dataChannel.bufferedAmount > BUFFER_THRESHOLD) {
            await new Promise(r => setTimeout(r, 10));
          }
          
          const end = Math.min(offset + CHUNK_SIZE, file.size);
          const chunk = await file.slice(offset, end).arrayBuffer();
          
          this.dataChannel.send(chunk);
          offset = end;
          
          // Throttle progress updates
          const now = Date.now();
          if (now - lastProgressUpdate > PROGRESS_THROTTLE || offset >= file.size) {
            onProgress(offset);
            lastProgressUpdate = now;
          }
        }
        resolve();
      };
      
      sendChunks().catch(reject);
    });
  }

  // Receiver methods
  async prepareToReceive(filesMetadata: FilesMetadata): Promise<void> {
    this.expectedMetadata = filesMetadata;
    this.receivedChunks = [];
    this.receivedSize = 0;
    this.headerReceived = false;
    this.transferHeader = null;
    
    // Reset large file chunking state
    this.fileChunks = [];
    this.currentChunkData = [];
    this.currentChunkSize = 0;
    this.totalChunksExpected = 1;
    this.chunksReceived = 0;
    this.originalFileName = '';
    this.originalFileSize = 0;
    
    console.log('Preparing to receive files:', filesMetadata);
    
    this.setupPeerConnection();
    this.setupSignalingListener();
    
    this.peerConnection!.ondatachannel = (event) => {
      console.log('Data channel received');
      this.dataChannel = event.channel;
      this.setupDataChannelForReceiving();
    };
  }

  private setupDataChannelForReceiving(): void {
    if (!this.dataChannel || !this.expectedMetadata) return;
    
    this.dataChannel.binaryType = 'arraybuffer';
    
    this.dataChannel.onmessage = (event) => {
      // Check if this is a string (header) or binary data
      if (typeof event.data === 'string') {
        try {
          this.transferHeader = JSON.parse(event.data) as TransferHeader;
          this.headerReceived = true;
          console.log('Received transfer header:', this.transferHeader);
          
          // Store large file info from first chunk header
          if (this.transferHeader.currentChunk === 0) {
            this.totalChunksExpected = this.transferHeader.totalChunks;
            this.originalFileName = this.transferHeader.fileName;
            this.originalFileSize = this.transferHeader.originalFileSize;
            this.fileChunks = [];
            this.chunksReceived = 0;
          }
          
          // Reset current chunk receiving state
          this.currentChunkData = [];
          this.currentChunkSize = 0;
          return;
        } catch {
          console.error('Failed to parse header');
        }
      }
      
      const chunk = event.data as ArrayBuffer;
      
      // Empty buffer signals end of current chunk transfer
      if (chunk.byteLength === 0) {
        console.log('Received end signal for chunk');
        this.finalizeChunk();
        return;
      }
      
      // Store the received data
      this.currentChunkData.push(chunk);
      this.currentChunkSize += chunk.byteLength;
      this.receivedSize += chunk.byteLength;
      
      // Throttle progress updates for performance
      const now = Date.now();
      if (now - this.lastProgressUpdate > PROGRESS_THROTTLE) {
        const totalBytes = this.originalFileSize || this.transferHeader?.originalFileSize || this.expectedMetadata!.totalSize;
        const currentChunk = (this.transferHeader?.currentChunk ?? 0) + 1;
        const totalChunks = this.transferHeader?.totalChunks ?? 1;
        
        this.config.onProgress?.({
          bytesTransferred: this.receivedSize,
          totalBytes: totalBytes,
          percentage: Math.round((this.receivedSize / totalBytes) * 100),
          totalFiles: this.expectedMetadata!.totalCount,
          currentFile: this.originalFileName || this.transferHeader?.fileName,
          currentChunk,
          totalChunks,
          chunkBytesTransferred: this.currentChunkSize,
          chunkTotalBytes: this.transferHeader?.chunkSize,
        });
        this.lastProgressUpdate = now;
      }
    };
    
    this.dataChannel.onerror = (error) => {
      console.error('Data channel error:', error);
      this.config.onError?.(new Error('Data channel error: ' + error));
    };
    
    this.dataChannel.onopen = () => {
      console.log('Receiver data channel opened');
    };
  }

  // Called when a chunk (or the entire file for small files) is received
  private finalizeChunk(): void {
    if (!this.transferHeader) return;
    
    // Combine the received data into a blob
    const chunkBlob = new Blob(this.currentChunkData);
    this.fileChunks.push(chunkBlob);
    this.chunksReceived++;
    
    console.log(`Chunk ${this.chunksReceived}/${this.totalChunksExpected} received, size: ${chunkBlob.size}`);
    
    // Check if all chunks are received
    if (this.chunksReceived >= this.totalChunksExpected) {
      console.log('All chunks received, finalizing download');
      this.finalizeDownload();
    } else {
      // Reset for next chunk
      this.currentChunkData = [];
      this.currentChunkSize = 0;
      this.headerReceived = false;
    }
  }

  private async finalizeDownload(): Promise<void> {
    if (!this.expectedMetadata) return;
    
    // Combine all chunks into final blob
    let blob: Blob;
    if (this.fileChunks.length > 1) {
      console.log(`Reassembling ${this.fileChunks.length} chunks`);
      blob = new Blob(this.fileChunks);
    } else if (this.fileChunks.length === 1) {
      blob = this.fileChunks[0];
    } else {
      // Fallback for old transfers without chunking
      blob = new Blob(this.receivedChunks);
    }
    
    // Use filename from header if available
    let filename: string;
    if (this.originalFileName) {
      filename = this.originalFileName;
    } else if (this.transferHeader) {
      filename = this.transferHeader.fileName;
    } else if (this.expectedMetadata.totalCount > 1 || this.expectedMetadata.isFolder) {
      filename = (this.expectedMetadata.folderName || 'files') + '.zip';
    } else {
      filename = this.expectedMetadata.files[0].name;
    }
    
    console.log('Triggering download:', filename, 'size:', blob.size);
    
    // Trigger download
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    
    // Clean up
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    
    // Clear chunk data to free memory
    this.fileChunks = [];
    this.currentChunkData = [];
    this.receivedChunks = [];
    
    this.config.onComplete?.();
  }

  private setupSignalingListener(): void {
    this.signalCleanup = onSignalReceived(this.sessionCode, async (payload, from) => {
      const myId = getSocketId();
      
      if (!this.targetPeerId && from) {
        this.targetPeerId = from;
      }
      
      console.log('Received signal from:', from);
      
      try {
        // Determine signal type from payload
        if ('sdp' in payload) {
          const sdp = payload as RTCSessionDescriptionInit;
          if (sdp.type === 'offer') {
            await this.handleOffer(sdp);
          } else if (sdp.type === 'answer') {
            await this.handleAnswer(sdp);
          }
        } else if ('candidate' in payload) {
          await this.handleIceCandidate(payload as RTCIceCandidateInit);
        }
      } catch (error) {
        console.error('Error handling signal:', error);
        this.config.onError?.(error as Error);
      }
    });
  }

  private async handleOffer(offer: RTCSessionDescriptionInit): Promise<void> {
    if (!this.peerConnection) return;
    
    console.log('Handling offer');
    await this.peerConnection.setRemoteDescription(offer);
    await this.processPendingIceCandidates();
    const answer = await this.peerConnection.createAnswer();
    await this.peerConnection.setLocalDescription(answer);
    
    if (this.targetPeerId) {
      console.log('Sending answer to:', this.targetPeerId);
      sendSignal({
        type: 'answer',
        payload: answer,
        to: this.targetPeerId,
      });
    }
  }

  private async handleAnswer(answer: RTCSessionDescriptionInit): Promise<void> {
    if (!this.peerConnection) return;
    console.log('Handling answer');
    await this.peerConnection.setRemoteDescription(answer);
    await this.processPendingIceCandidates();
  }

  private async handleIceCandidate(candidate: RTCIceCandidateInit): Promise<void> {
    if (!this.peerConnection) return;
    
    // Queue candidate if remote description not yet set
    if (!this.peerConnection.remoteDescription) {
      console.log('Queueing ICE candidate (waiting for remote description)');
      this.pendingIceCandidates.push(candidate);
      return;
    }
    
    console.log('Handling ICE candidate');
    await this.peerConnection.addIceCandidate(new RTCIceCandidate(candidate));
  }
  
  private async processPendingIceCandidates(): Promise<void> {
    if (!this.peerConnection) return;
    
    console.log(`Processing ${this.pendingIceCandidates.length} queued ICE candidates`);
    for (const candidate of this.pendingIceCandidates) {
      await this.peerConnection.addIceCandidate(new RTCIceCandidate(candidate));
    }
    this.pendingIceCandidates = [];
  }

  close(): void {
    console.log('Closing WebRTC connection');
    this.signalCleanup?.();
    this.dataChannel?.close();
    this.peerConnection?.close();
    this.peerConnection = null;
    this.dataChannel = null;
    this.targetPeerId = null;
  }
}
