'use client';

import { getPusherClient, disconnectPusher } from './pusher-client';
import type { FilesMetadata, SignalingMessage } from '@/types';
import type { Channel } from 'pusher-js';

let currentChannel: Channel | null = null;
let clientId: string | null = null;
let currentCode: string | null = null;

// Generate a unique client ID
function getClientId(): string {
  if (!clientId) {
    clientId = Math.random().toString(36).substring(2, 15);
  }
  return clientId;
}

export function getSocketId(): string {
  return getClientId();
}

export function disconnectSocket(): void {
  if (currentChannel) {
    currentChannel.unbind_all();
    getPusherClient().unsubscribe(`session-${currentCode}`);
    currentChannel = null;
  }
  currentCode = null;
  disconnectPusher();
}

// Subscribe to a session channel
function subscribeToSession(code: string): Channel {
  if (currentChannel && currentCode === code) {
    return currentChannel;
  }
  
  if (currentChannel) {
    getPusherClient().unsubscribe(`session-${currentCode}`);
  }
  
  currentCode = code;
  currentChannel = getPusherClient().subscribe(`session-${code}`);
  return currentChannel;
}

// Session management
export async function createSession(
  code: string,
  filesMetadata: FilesMetadata,
  password?: string
): Promise<void> {
  const response = await fetch('/api/signaling', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'create-session',
      code,
      senderId: getClientId(),
      metadata: filesMetadata,
      password,
    }),
  });
  
  if (!response.ok) {
    throw new Error('Failed to create session');
  }
  
  // Subscribe to the session channel
  subscribeToSession(code);
}

export async function joinSession(
  code: string, 
  password?: string,
  metadataFromUrl?: FilesMetadata | null
): Promise<{ success: boolean; error?: string; filesMetadata?: FilesMetadata; senderId?: string }> {
  try {
    // Subscribe to the session channel first
    subscribeToSession(code);
    
    // Notify sender that receiver has joined
    const response = await fetch('/api/signaling', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'join-session',
        code,
        receiverId: getClientId(),
        password,
      }),
    });
    
    const data = await response.json();
    
    // Even if server doesn't have session (serverless issue), 
    // we can still work if we have metadata from URL
    if (!response.ok && !metadataFromUrl) {
      if (data.needsPassword) {
        return { success: false, error: 'PASSWORD_REQUIRED' };
      }
      return { success: false, error: data.error || 'Failed to join session' };
    }
    
    return { 
      success: true, 
      filesMetadata: metadataFromUrl || data.metadata, 
      senderId: data.senderId 
    };
  } catch (error) {
    // If we have metadata from URL, we can still proceed
    if (metadataFromUrl) {
      subscribeToSession(code);
      return { success: true, filesMetadata: metadataFromUrl };
    }
    return { success: false, error: 'Failed to connect' };
  }
}

// Check if session exists
export async function checkSession(code: string): Promise<{ exists: boolean; needsPassword: boolean }> {
  const response = await fetch(`/api/signaling?code=${code}`);
  const data = await response.json();
  return { exists: data.exists, needsPassword: data.needsPassword || false };
}

// Signaling
export async function sendSignal(message: Omit<SignalingMessage, 'from'>): Promise<void> {
  await fetch('/api/signaling', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'signal',
      code: currentCode,
      senderId: getClientId(),
      to: message.to,
      signal: { type: message.type, payload: message.payload },
    }),
  });
}

export function notifyTransferComplete(code: string): void {
  fetch('/api/signaling', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'close-session',
      code,
    }),
  });
}

// Event listeners
export function onPeerConnected(code: string, callback: (data: { peerId: string }) => void): () => void {
  const channel = subscribeToSession(code);
  channel.bind('peer-connected', callback);
  return () => channel?.unbind('peer-connected', callback);
}

export function onSignalReceived(code: string, callback: (signal: RTCSessionDescriptionInit | RTCIceCandidateInit, from?: string) => void): () => void {
  // Make sure we're subscribed to the channel
  const channel = subscribeToSession(code);
  
  const handler = (data: { from: string; to: string; signal: { type: string; payload: any } }) => {
    // Only process signals meant for us
    if (data.to === getClientId() || !data.to) {
      callback(data.signal.payload, data.from);
    }
  };
  
  channel.bind('signal', handler);
  return () => channel?.unbind('signal', handler);
}

export function onSessionClosed(callback: () => void): () => void {
  if (!currentChannel) return () => {};
  currentChannel.bind('session-closed', callback);
  return () => currentChannel?.unbind('session-closed', callback);
}

// Legacy compatibility - no longer needed but kept for interface compatibility  
export function getSocket(): any {
  return { id: getClientId(), connected: true };
}

export function onSessionCreated(callback: (data: { code: string }) => void): () => void {
  return () => {};
}

export function onSessionJoined(callback: (data: { code: string; filesMetadata: FilesMetadata }) => void): () => void {
  return () => {};
}

export function onSessionError(callback: (data: { message: string }) => void): () => void {
  return () => {};
}

export function onPeerDisconnected(callback: (data: { peerId: string }) => void): () => void {
  return () => {};
}
