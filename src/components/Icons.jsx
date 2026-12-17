import React from 'react';

const S = ({ size = 18, children, stroke = 'currentColor', width = 1.9 }) => (
  <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={stroke} strokeWidth={width} strokeLinecap="round" strokeLinejoin="round">{children}</svg>
);

export const IconRefresh = p => <S {...p} width={2.4}><path d="M20 11a8 8 0 1 0-2.3 5.7" /><path d="M20 4v7h-7" /></S>;
export const IconSearch = p => <S {...p}><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></S>;
export const IconSettings = p => <S {...p}><circle cx="12" cy="12" r="3" /><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1" /></S>;
export const IconFilter = p => <S {...p} width={2}><path d="M4 5h16l-6 8v5l-4 2v-7z" /></S>;
export const IconReply = p => <S {...p}><path d="M10 8L4 13l6 5" /><path d="M4 13h10a6 6 0 0 1 6 6" /></S>;
export const IconForward = p => <S {...p}><path d="M14 8l6 5-6 5" /><path d="M20 13H10a6 6 0 0 0-6 6" /></S>;
export const IconArchive = p => <S {...p}><rect x="3" y="4" width="18" height="5" rx="1" /><path d="M5 9v10h14V9M10 13h4" /></S>;
export const IconTrash = p => <S {...p}><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></S>;
export const IconMail = p => <S {...p}><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 7l9 6 9-6" /></S>;
export const IconPen = p => <S {...p}><path d="M4 20h4L19 9l-4-4L4 16z" /><path d="M13 7l4 4" /></S>;
export const IconClip = p => <S {...p}><path d="M20 11l-8.5 8.5a5 5 0 0 1-7-7L13 4a3.5 3.5 0 0 1 5 5l-8.5 8.5a2 2 0 0 1-3-3L14 7" /></S>;
export const IconX = p => <S {...p}><path d="M6 6l12 12M18 6L6 18" /></S>;
export const IconFolder = p => <S {...p}><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></S>;
export const IconDot = p => <S {...p}><circle cx="12" cy="12" r="4" /></S>;
export const IconStar = ({ filled, ...p }) => (
  <svg aria-hidden="true" width={p.size || 18} height={p.size || 18} viewBox="0 0 24 24" fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth={1.9} strokeLinejoin="round"><path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z" /></svg>
);
export const IconPlus = p => <S {...p}><path d="M12 5v14M5 12h14" /></S>;
export const IconUp = p => <S {...p}><path d="M12 19V5M6 11l6-6 6 6" /></S>;
export const IconDown = p => <S {...p}><path d="M12 5v14M6 13l6 6 6-6" /></S>;

// 親フォルダ：段ボール箱
export const IconBox = ({ size = 18 }) => (
  <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" strokeLinejoin="round" strokeLinecap="round">
    <path d="M3.5 9.5h17v10a1 1 0 0 1-1 1h-15a1 1 0 0 1-1-1z" fill="#D9B47A" stroke="#7A5A2E" strokeWidth="1.4" />
    <path d="M2.5 6.5l1-3h17l1 3v3h-19z" fill="#E7C996" stroke="#7A5A2E" strokeWidth="1.4" />
    <path d="M10.5 3.5h3v9.5l-1.5-1-1.5 1z" fill="#F4E6C7" stroke="#7A5A2E" strokeWidth="1.1" />
    <path d="M6 15.5h4M6 17.5h2.5" stroke="#7A5A2E" strokeWidth="1.1" />
  </svg>
);

// 子フォルダ：薄い茶色のフォルダ（段ボールと同じ系統の色）
export const IconFolderLight = ({ size = 17 }) => (
  <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" strokeLinejoin="round">
    <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" fill="#F0DFC0" stroke="#A47E4A" strokeWidth="1.5" />
    <path d="M3 10h18" stroke="#A47E4A" strokeWidth="1.1" opacity="0.6" />
  </svg>
);

export const IconInbox = p => <S {...p}><path d="M4 13l2.5-7h11L20 13v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z" /><path d="M4 13h4.5l1 2h5l1-2H20" /></S>;
export const IconSend = p => <S {...p}><path d="M4 12l16-7-6 15-3-6z" /><path d="M11 14l9-9" /></S>;
export const IconDraft = p => <S {...p}><path d="M6 3h9l4 4v14H6z" /><path d="M14 3v5h5" /></S>;
export const IconBan = p => <S {...p}><circle cx="12" cy="12" r="8" /><path d="M6.5 6.5l11 11" /></S>;
export const IconChevron = ({ open, size = 14 }) => (
  <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"
    style={{ transform: open ? 'rotate(90deg)' : 'none', transition: 'transform 0.12s' }}><path d="M9 6l6 6-6 6" /></svg>
);
export const IconSun = p => <S {...p}><circle cx="12" cy="12" r="4" /><path d="M12 2.5v2.5M12 19v2.5M4.6 4.6l1.8 1.8M17.6 17.6l1.8 1.8M2.5 12H5M19 12h2.5M4.6 19.4l1.8-1.8M17.6 6.4l1.8-1.8" /></S>;
export const IconMoon = p => <S {...p}><path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z" /></S>;
export const IconAuto = ({ size = 18 }) => (
  <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9">
    <circle cx="12" cy="12" r="8" /><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor" stroke="none" />
  </svg>
);
export const IconCalendar = p => <S {...p}><rect x="3.5" y="5" width="17" height="15" rx="2" /><path d="M3.5 10h17M8 3v4M16 3v4" /></S>;
export const IconTodo = p => <S {...p} width={2}><path d="m4 7 2 2 3-3M4 15l2 2 3-3M12 8h8M12 16h8" /></S>;
export const IconClock = p => <S {...p} width={2}><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></S>;
export const IconBriefcase = p => <S {...p} width={2}><rect x="3" y="7" width="18" height="13" rx="2" /><path d="M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M3 12.5h18" /></S>;
export const IconCopy = p => <S {...p} width={2}><rect x="9" y="9" width="12" height="12" rx="2" /><path d="M5 15V5a2 2 0 0 1 2-2h10" /></S>;
