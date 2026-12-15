export const palette = {
  bg: '#0A0E10',
  panel: '#111819',
  panel2: '#0E1416',
  ink: '#E8F0ED',
  ink2: '#C4D1CC',
  muted: '#94A29D',
  faint: '#7A8883',
  line: '#202A2C',
  brand: '#3FD1B4',
  brandInk: '#061512',
  brandTint: '#0E2A26',
  pending: '#F0B45F',
  confirmed: '#8FAEFF',
  live: '#5BD69B',
  danger: '#F2796F',
  neutral: '#9CA9A5',
  ai: '#D9B678',
} as const;

export const motion = {
  d1: '120ms',
  d2: '220ms',
  d3: '360ms',
  d4: '560ms',
  d5: '900ms',
  stagger: '42ms',
  out: 'cubic-bezier(.16,1,.3,1)',
  inOut: 'cubic-bezier(.65,0,.35,1)',
  spring: 'cubic-bezier(.34,1.3,.44,1)',
} as const;

/** 玩家端 7 态对外映射（内部 10 态不外泄） */
export const PLAYER_ORDER_STATES = {
  PENDING_PAY: '待支付',
  PENDING_GROUP: '待成局',
  CONFIRMED: '待到场',
  CHECKED_IN: '已到店',
  IN_PROGRESS: '进行中',
  COMPLETED: '已完成',
  CANCELLED: '已取消',
} as const;

export type PlayerOrderState = keyof typeof PLAYER_ORDER_STATES;
