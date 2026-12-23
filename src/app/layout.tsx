import './globals.css';
import './cb-ui.css';
// Loading feedback (23-12-2026): page placeholder and top progress bar while the next page is built.
import './cb-smooth.css';
import { ReactNode } from 'react';
import CloudflareAutoLogin from '@/components/CloudflareAutoLogin';
import ActivityTracker from '@/components/ActivityTracker';
import InputGuard from '@/components/InputGuard';

export const metadata = {
  title: 'Ceebuild Items & Docket Dashboard',
  description: 'Quotation Items and Docket Party Management System',
  icons: {
    icon: '/icon.png',
    shortcut: '/icon.png',
    apple: '/icon.png',
  },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <link rel="icon" href="/icon.png" type="image/png" />
        <link rel="shortcut icon" href="/icon.png" type="image/png" />
        <link rel="apple-touch-icon" href="/icon.png" />
      </head>
      <body className="min-h-screen bg-slate-50 antialiased text-slate-900">
        <CloudflareAutoLogin />
        {/* Usage beacon + 30-min auto logout for non-admin users (admin panel 02-12-2026). */}
        <ActivityTracker />
        <InputGuard />
        {children}
      </body>
    </html>
  );
}
