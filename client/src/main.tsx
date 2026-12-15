import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { captureInviteFromUrl } from './auth/pendingInvite';
import { App } from './App';
import { wakeServer } from './net/serverWake';
import './styles/global.css';

// 초대 링크(/invite/<토큰>)로 들어왔으면 토큰을 보관하고 주소창에서 지운다
captureInviteFromUrl();

// 무료 서버가 잠들어 있을 수 있으니 페이지를 열자마자 깨우기 시작한다 (로그인하는 동안 깨어난다)
void wakeServer();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
