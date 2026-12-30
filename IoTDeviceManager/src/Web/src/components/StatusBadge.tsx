import React from 'react';

export const StatusBadge: React.FC<{ state?: string | null; label?: string }> = ({ state, label }) => {
  const raw = (state ?? 'Unknown').trim();
  const key = raw.toLowerCase();
  let cls = 'status-unknown';
  if (['online', 'connected', 'success', 'acknowledged', 'active', 'on', 'ok'].includes(key)) cls = 'status-online';
  else if (['offline', 'error', 'failed', 'fault', 'critical', 'disabled', 'denied'].includes(key)) cls = 'status-offline';
  else if (['stale', 'reconnecting', 'connecting', 'warning', 'timedout', 'published', 'pending'].includes(key)) cls = 'status-stale';
  else if (['waitingforfirstmessage', 'waiting'].includes(key)) cls = 'status-waiting';

  const text = label ?? (raw === 'WaitingForFirstMessage' ? 'Waiting for first message' : raw);
  return <span className={`status-badge ${cls}`}>{text}</span>;
};
