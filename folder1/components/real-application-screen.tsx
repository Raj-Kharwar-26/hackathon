'use client';

import { useEffect, useRef } from 'react';
import type { Locale } from '@/lib/types';

export function RealApplicationScreen({ screen, title, locale }: { screen: string; title: string; locale: Locale }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const observer = useRef<ResizeObserver | null>(null);
  useEffect(() => () => observer.current?.disconnect(), []);

  function fitContent() {
    observer.current?.disconnect();
    const element = frame.current;
    const body = element?.contentDocument?.body;
    if (!element || !body) return;
    const resize = () => { element.style.height = Math.max(280, Math.ceil(body.getBoundingClientRect().height)) + 'px'; };
    observer.current = new ResizeObserver(resize);
    observer.current.observe(body);
    resize();
  }

  const params = new URLSearchParams({ screen, locale });
  return <iframe ref={frame} className="real-application-screen" title={title}
    src={`/workspace?${params}`} allow="microphone" onLoad={fitContent} />;
}
