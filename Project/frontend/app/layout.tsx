import type { Metadata, Viewport } from 'next';
import localFont from 'next/font/local';
import type { ReactNode } from 'react';
import { productName, productTagline } from '../../shared/labels';
import { AmbientMesh } from '../components/AmbientMesh';
import { LiquidFilter } from '../components/LiquidFilter';
import { QueryProvider } from '../components/QueryProvider';
import { serverApi } from '../lib/serverApi';
import type { SessionUser } from '../lib/types';
import './globals.css';

const heebo = localFont({
  src: [
    { path: '../fonts/heebo-hebrew-400.woff2', weight: '400', style: 'normal' },
    { path: '../fonts/heebo-latin-400.woff2', weight: '400', style: 'normal' },
    { path: '../fonts/heebo-hebrew-500.woff2', weight: '500', style: 'normal' },
    { path: '../fonts/heebo-latin-500.woff2', weight: '500', style: 'normal' },
    { path: '../fonts/heebo-hebrew-600.woff2', weight: '600', style: 'normal' },
    { path: '../fonts/heebo-latin-600.woff2', weight: '600', style: 'normal' },
    { path: '../fonts/heebo-hebrew-700.woff2', weight: '700', style: 'normal' },
    { path: '../fonts/heebo-latin-700.woff2', weight: '700', style: 'normal' },
  ],
  display: 'swap',
  preload: true,
  adjustFontFallback: false,
  variable: '--font-heebo',
});

const manrope = localFont({
  src: [
    { path: '../fonts/manrope-latin-400.woff2', weight: '400', style: 'normal' },
    { path: '../fonts/manrope-latin-500.woff2', weight: '500', style: 'normal' },
    { path: '../fonts/manrope-latin-600.woff2', weight: '600', style: 'normal' },
    { path: '../fonts/manrope-latin-700.woff2', weight: '700', style: 'normal' },
    { path: '../fonts/manrope-latin-800.woff2', weight: '800', style: 'normal' },
  ],
  display: 'swap',
  preload: true,
  adjustFontFallback: false,
  variable: '--font-manrope',
});

const themeBoot = `(function(){try{var t=localStorage.getItem('shadow-ledger-theme');if(t!=='light'&&t!=='dark')t='dark';document.documentElement.setAttribute('data-theme',t);document.documentElement.style.colorScheme=t;var c=t==='light'?'#cfe5f8':'#0b1622';var metas=document.querySelectorAll('meta[name="theme-color"]');if(!metas.length){var m=document.createElement('meta');m.setAttribute('name','theme-color');m.setAttribute('content',c);document.head.appendChild(m);}else{for(var i=0;i<metas.length;i++)metas[i].setAttribute('content',c);}var g=localStorage.getItem('shadow-ledger-glass');if(g!=='frosted'&&g!=='liquid')g='liquid';document.documentElement.setAttribute('data-glass',g);document.documentElement.classList.toggle('liquid',g==='liquid');}catch(e){document.documentElement.setAttribute('data-theme','dark');document.documentElement.setAttribute('data-glass','liquid');document.documentElement.classList.add('liquid');}})();`;

export const metadata: Metadata = {
  title: productName,
  description: productTagline,
  applicationName: productName,
  manifest: '/manifest.json',
  appleWebApp: {
    capable: true,
    title: productName,
    statusBarStyle: 'default',
  },
  icons: {
    icon: [
      { url: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { url: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
    apple: [{ url: '/icons/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }],
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: [
    { media: '(prefers-color-scheme: dark)', color: '#0b1622' },
    { media: '(prefers-color-scheme: light)', color: '#cfe5f8' },
  ],
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  const initialSession = await serverApi<SessionUser>('/api/auth/me');
  return (
    <html lang="he" dir="rtl" data-theme="dark" data-glass="liquid" className="liquid" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeBoot }} />
      </head>
      <body className={`${heebo.variable} ${manrope.variable} ${heebo.className}`}>
        <AmbientMesh />
        <LiquidFilter />
        <QueryProvider initialSession={initialSession}>{children}</QueryProvider>
      </body>
    </html>
  );
}
