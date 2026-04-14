import { NextRequest, NextResponse } from 'next/server';
import pusher from '@/lib/pusher-server';

// In-memory session store (use Vercel KV for production)
// Note: This works for demo but won't persist across serverless invocations
// For production, use Vercel KV or Upstash Redis
const sessions = new Map<string, {
  senderId: string;
  metadata: any;
  password?: string;
  createdAt: number;
}>();

// Clean up old sessions (older than 1 hour)
function cleanupSessions() {
  const now = Date.now();
  for (const [code, session] of sessions) {
    if (now - session.createdAt > 60 * 60 * 1000) {
      sessions.delete(code);
    }
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { action, code, senderId, receiverId, metadata, password, signal, to } = body;

    cleanupSessions();

    switch (action) {
      case 'create-session': {
        sessions.set(code, {
          senderId,
          metadata,
          password,
          createdAt: Date.now(),
        });
        return NextResponse.json({ success: true });
      }

      case 'join-session': {
        const session = sessions.get(code);
        
        // Check password FIRST (before notifying sender)
        if (session && session.password && session.password !== password) {
          return NextResponse.json({ error: 'Invalid password', needsPassword: true }, { status: 401 });
        }
        
        // Password is correct (or no password required), notify sender
        await pusher.trigger(`session-${code}`, 'peer-connected', {
          peerId: receiverId,
        });
        
        // If we have session in memory, return metadata
        if (session) {
          return NextResponse.json({ 
            success: true, 
            metadata: session.metadata,
            senderId: session.senderId,
          });
        }
        
        // Session not in memory, but that's OK - metadata comes from URL
        return NextResponse.json({ success: true });
      }

      case 'signal': {
        // Forward WebRTC signaling through Pusher
        await pusher.trigger(`session-${code}`, 'signal', {
          from: senderId,
          to,
          signal,
        });
        return NextResponse.json({ success: true });
      }

      case 'close-session': {
        sessions.delete(code);
        await pusher.trigger(`session-${code}`, 'session-closed', {});
        return NextResponse.json({ success: true });
      }

      default:
        return NextResponse.json({ error: 'Invalid action' }, { status: 400 });
    }
  } catch (error) {
    console.error('Signaling error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get('code');
  
  if (!code) {
    return NextResponse.json({ error: 'Code required' }, { status: 400 });
  }

  const session = sessions.get(code);
  if (!session) {
    return NextResponse.json({ exists: false });
  }

  return NextResponse.json({ 
    exists: true, 
    needsPassword: !!session.password,
    metadata: session.metadata,
  });
}
