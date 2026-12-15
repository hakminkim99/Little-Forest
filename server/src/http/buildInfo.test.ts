/** 업데이트 9 작업 3: /api/health 의 version·commit */
import { describe, expect, it } from 'vitest';
import { shortCommit, versionLabel, VERSION_MISMATCH_MESSAGE } from '@little-forest/shared';
import { SERVER_VERSION, buildInfo } from './buildInfo';

describe('buildInfo', () => {
  it('Render 커밋이 있으면 앞 7글자', () => {
    expect(buildInfo({ RENDER_GIT_COMMIT: '8e661e5f0c2b4b1d9a7e6f5d4c3b2a1908172635' })).toEqual({ version: SERVER_VERSION, commit: '8e661e5' });
  });
  it('환경변수가 없거나 이상하면 "local"', () => {
    expect(buildInfo({}).commit).toBe('local');
    expect(buildInfo({ RENDER_GIT_COMMIT: '' }).commit).toBe('local');
    expect(buildInfo({ RENDER_GIT_COMMIT: 'not-a-sha!' }).commit).toBe('local');
  });
  it('version 은 server/package.json 의 버전', () => {
    expect(SERVER_VERSION).toMatch(/^\d+\.\d+\.\d+/);
  });
  it('비밀 정보 없이 version·commit 두 칸만', () => {
    expect(Object.keys(buildInfo({ RENDER_GIT_COMMIT: 'abcdef1234', SUPABASE_SECRET_KEY: 'sb_secret_x' })).sort()).toEqual(['commit', 'version']);
  });
});

describe('화면·서버 버전 표시', () => {
  it('shortCommit', () => {
    expect(shortCommit('ABCDEF1234567')).toBe('abcdef1');
    expect(shortCommit(undefined)).toBe('local');
  });
  it('같으면 안내 없음, 다르면 새로고침 안내, local 이면 비교하지 않음', () => {
    expect(versionLabel('abc1234', 'abc1234')).toEqual({ text: '화면 abc1234 · 서버 abc1234', mismatch: false });
    expect(versionLabel('abc1234', 'def5678').mismatch).toBe(true);
    expect(versionLabel('local', 'def5678').mismatch).toBe(false);
    expect(versionLabel('abc1234', null)).toEqual({ text: '화면 abc1234 · 서버 …', mismatch: false });
    expect(VERSION_MISMATCH_MESSAGE).toContain('새로고침');
  });
});
