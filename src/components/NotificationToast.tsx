'use client';

import type { Notification } from '@/types';
import { useEffect } from 'react';

interface NotificationToastProps {
  notification: Notification;
  onDismiss: (id: string) => void;
}

export default function NotificationToast({ notification, onDismiss }: NotificationToastProps) {
  useEffect(() => {
    const timer = setTimeout(() => {
      onDismiss(notification.id);
    }, 4000);
    
    return () => clearTimeout(timer);
  }, [notification.id, onDismiss]);

  const styles = {
    info: 'bg-neutral-900 text-white',
    success: 'bg-neutral-900 text-white',
    error: 'bg-red-600 text-white',
  }[notification.type];

  return (
    <div 
      className={`
        ${styles} px-4 py-3 rounded-lg shadow-lg
        flex items-center gap-3 min-w-[280px] max-w-[360px] animate-fade-in
        text-sm
      `}
    >
      <span className="flex-1">{notification.message}</span>
      <button
        onClick={() => onDismiss(notification.id)}
        className="hover:opacity-70 transition-opacity ml-2"
      >
        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
        </svg>
      </button>
    </div>
  );
}

interface NotificationContainerProps {
  notifications: Notification[];
  onDismiss: (id: string) => void;
}

export function NotificationContainer({ notifications, onDismiss }: NotificationContainerProps) {
  if (notifications.length === 0) return null;

  return (
    <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2">
      {notifications.map((notification) => (
        <NotificationToast
          key={notification.id}
          notification={notification}
          onDismiss={onDismiss}
        />
      ))}
    </div>
  );
}
