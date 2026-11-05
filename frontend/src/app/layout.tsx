import type { Metadata } from 'next';
import { Montserrat } from 'next/font/google';
import Shell from '@/components/Shell';
import './globals.css';

const montserrat = Montserrat({
  subsets: ['latin', 'cyrillic'],
  weight: ['300', '400', '500'],
  variable: '--font-montserrat',
});

// Тема и размытие стекла до отрисовки. Ключ fill-theme остался от прошлой версии
const THEME_SCRIPT = `try{var d=document.documentElement,p=JSON.parse(localStorage.getItem('fill-prefs')||'{}'),t=p.theme||localStorage.getItem('fill-theme'),b=p.glassBlur;if(['silver','dark','light','glass'].indexOf(t)>-1)d.dataset.theme=t;if(typeof b==='number'&&b>=0&&b<=40)d.style.setProperty('--glass-blur',b+'px')}catch(e){}`;

export const metadata: Metadata = {
  title: 'FILL AI',
  description: 'Генератор персонализированных мини-курсов на любой запрос: конспект, тесты, задания, видео и граф знаний.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ru" className={montserrat.variable} data-theme="silver" suppressHydrationWarning>
      <head>
        {/* Тема до первой отрисовки, чтобы не мигало */}
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body className="font-sans">
        <Shell>{children}</Shell>
      </body>
    </html>
  );
}
