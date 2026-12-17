import { newReminders } from './reminders';
import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  useRef,
} from 'react';
import api from '../services/api';
import { toast } from 'react-toastify';
import { useAuth } from './AuthContext';
import '../workspace.css';
const C = createContext({});
export const useWorkspace = () => useContext(C);
export const fmt = (v) =>
  v
    ? new Date(v).toLocaleString('en-IN', {
        timeZone: 'Asia/Kolkata',
        dateStyle: 'medium',
        timeStyle: 'short',
      })
    : '—';
export const day = (d = new Date()) =>
  new Date(+new Date(d) + 19800000).toISOString().slice(0, 10);
export const problem = (e) =>
  toast.error(e.response?.data?.message || 'Could not complete request');
export const home = (role) =>
  role === 'admin'
    ? '/admin/leads'
    : role === 'demo_agent'
      ? '/demo/dashboard'
      : '/calling/dashboard';
export default function Workspace({ children }) {
  const { user } = useAuth();
  const [connected, setConnected] = useState(false);
  const [data, set] = useState({
    segments: [],
    agents: [],
    reminders: [],
    events: [],
    chips: [],
    reasons: [],
  });
  const cursor = useRef(null),
    seen = useRef(new Set()),
    audio = useRef(null);
  const refresh = useCallback(async () => {
    try {
      const { data: r } = await api.get('/leads/website/new', {
        params: { since: cursor.current || 0 },
      });
      const initial = cursor.current === null;
      if (!initial) {
        for (const e of r.events.filter((e) => e.id > cursor.current)) {
          if (e.type === 'assigned' && r.events.some(other =>
            other.leadId === e.leadId && other.id > cursor.current &&
            ['demo_scheduled', 'demo_rescheduled', 'website_booking'].includes(other.type))) continue;
          toast.info([e.type.replaceAll('_', ' '), e.name, e.scheduledAt && fmt(e.scheduledAt)].filter(Boolean).join(' · '));
          if (e.type === 'website_booking' && audio.current) {
            const a = audio.current,
              o = a.createOscillator(),
              g = a.createGain();
            g.gain.value = 0.06;
            o.connect(g);
            g.connect(a.destination);
            o.start();
            o.stop(a.currentTime + 0.18);
          }
        }
      }
      cursor.current = Math.max(
        cursor.current || 0,
        ...r.events.map((e) => e.id),
      );
      for (const f of newReminders(user.id, r.reminders, initial, seen.current)) {
        toast.info(f.name + ' · ' + f.type + ' · ' + fmt(f.dueAt), {
          toastId: [user.id, f.id, f.dueAt].join(':'),
        });
      }
      set((prev) => ({
        ...r,
        events: [
          ...r.events,
          ...prev.events.filter((x) => !r.events.some((y) => x.id === y.id)),
        ].slice(0, 15),
      }));
    } catch (e) {
      if (cursor.current === null) problem(e);
    }
  }, [user.id]);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let retry;
    async function listen() {
      // Own controller per attempt: a stalled connection is cut by the watchdog
      // without stopping the outer effect.
      const attempt = new AbortController();
      const stop = () => attempt.abort();
      signal.addEventListener('abort', stop);
      // The server sends ": ping" every 15 s. No bytes for 40 s = the link is
      // dead (Wi-Fi drop, sleep, proxy cut) even if the browser never noticed.
      let watchdog;
      const alive = () => {
        clearTimeout(watchdog);
        watchdog = setTimeout(stop, 40000);
      };
      try {
        alive();
        const response = await fetch(api.defaults.baseURL + '/leads/website/stream', {
          headers: { Authorization: 'Bearer ' + localStorage.getItem('token') },
          signal: attempt.signal,
        });
        if (!response.ok) throw new Error('Stream unavailable');
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let pending = '';
        while (!attempt.signal.aborted) {
          const { value, done } = await reader.read();
          if (done) break;
          alive();
          pending += decoder.decode(value, { stream: true });
          const frames = pending.split('\n\n');
          pending = frames.pop();
          for (const frame of frames) {
            if (frame === 'data: ready') setConnected(true);
            if (frame.startsWith('data: ')) refresh();
          }
        }
      } catch {
        // The local reminder refresh also covers any missed notifications.
      } finally {
        clearTimeout(watchdog);
        signal.removeEventListener('abort', stop);
        if (!signal.aborted) {
          setConnected(false);
          retry = setTimeout(listen, 2000);
        }
      }
    }
    listen();
    return () => {
      clearTimeout(retry);
      controller.abort();
    };
  }, [refresh]);
  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, 25000);
    const enable = () => {
      if (window.AudioContext && !audio.current)
        audio.current = new AudioContext();
    };
    window.addEventListener('pointerdown', enable, { once: true });
    return () => {
      clearInterval(timer);
      window.removeEventListener('pointerdown', enable);
      audio.current?.close();
      audio.current = null;
    };
  }, [refresh]);
  return (
    <C.Provider value={{ ...data, user, connected, refresh, base: home(user.role) }}>
      {children}
    </C.Provider>
  );
}
