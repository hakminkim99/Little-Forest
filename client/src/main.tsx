import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { captureInviteFromUrl } from './auth/pendingInvite';
import { App } from './App';
import './styles/global.css';

// 초대 링크(/invite/<토큰>)로 들어왔으면 토큰을 보관하고 주소창에서 지운다
captureInviteFromUrl();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
