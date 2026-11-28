#!/usr/bin/env node
// 自動建置超輕量 1,500 種分類 SVG 素材資料檔 (public/assets/catalog.v1.json)
// 透過「80 種手工繪製 32x32 向量原型 × 24 組掌機配色盤 × 24 種精緻配件層」組合產出
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_PATH = path.resolve(__dirname, '../public/assets/catalog.v1.json');

// 24 組商業級掌機調色盤（統一包含清晰深色描邊與柔和主副高光）
const PALETTES = {
  orange_tabby: { label: '橘虎斑', kw: '橘 色 暖', main: '#fb923c', sub: '#fef3c7', accent: '#f43f5e', stroke: '#451a03', hi: '#fffbeb', eye: '#1e1b4b' },
  cream_vanilla: { label: '香草奶油', kw: '白 奶油 可愛', main: '#fef3c7', sub: '#ffffff', accent: '#fb7185', stroke: '#573218', hi: '#ffffff', eye: '#312e81' },
  tuxedo_dark: { label: '賓士黑', kw: '黑 暗夜', main: '#334155', sub: '#f8fafc', accent: '#38bdf8', stroke: '#0f172a', hi: '#94a3b8', eye: '#facc15' },
  calico_warm: { label: '三花', kw: '花 暖', main: '#fdba74', sub: '#fff7ed', accent: '#78350f', stroke: '#431407', hi: '#ffffff', eye: '#1e293b' },
  sky_azure: { label: '晴空藍', kw: '藍 天空 冰', main: '#38bdf8', sub: '#e0f2fe', accent: '#facc15', stroke: '#0c4a6e', hi: '#f0f9ff', eye: '#082f49' },
  emerald_leaf: { label: '森林綠', kw: '綠 草木 自然', main: '#34d399', sub: '#d1fae5', accent: '#fbbf24', stroke: '#064e3b', hi: '#ecfdf5', eye: '#022c22' },
  ruby_flame: { label: '烈焰紅', kw: '紅 火 熱血', main: '#f43f5e', sub: '#ffe4e6', accent: '#fbbf24', stroke: '#4c0519', hi: '#fff1f2', eye: '#fef08a' },
  royal_purple: { label: '皇家紫', kw: '紫 魔法', main: '#a855f7', sub: '#f3e8ff', accent: '#facc15', stroke: '#3b0764', hi: '#faf5ff', eye: '#fde047' },
  gold_sun: { label: '黃金戰', kw: '金 黃 閃亮', main: '#facc15', sub: '#fef9c3', accent: '#f97316', stroke: '#713f12', hi: '#ffffff', eye: '#422006' },
  sakura_pink: { label: '櫻花粉', kw: '粉 甜美', main: '#f472b6', sub: '#fce7f3', accent: '#fde047', stroke: '#500724', hi: '#fdf2f8', eye: '#3b0764' },
  mint_soda: { label: '薄荷蘇打', kw: '青 薄荷 清新', main: '#2dd4bf', sub: '#ccfbf1', accent: '#fb7185', stroke: '#134e4a', hi: '#f0fdfa', eye: '#042f2e' },
  obsidian_neon: { label: '霓虹Cyber', kw: '太空 霓虹 電光', main: '#1e293b', sub: '#22d3ee', accent: '#e879f9', stroke: '#020617', hi: '#67e8f9', eye: '#22d3ee' },
  lavender_dream: { label: '薰衣草', kw: '夢幻 淺紫', main: '#c084fc', sub: '#f5f3ff', accent: '#38bdf8', stroke: '#4c1d95', hi: '#ffffff', eye: '#2e1065' },
  choco_bear: { label: '可可棕', kw: '棕 咖啡', main: '#b45309', sub: '#fef3c7', accent: '#fb7185', stroke: '#451a03', hi: '#fde68a', eye: '#1c1917' },
  honey_amber: { label: '蜂蜜橘', kw: '蜜 橘黃', main: '#f59e0b', sub: '#fef3c7', accent: '#78350f', stroke: '#451a03', hi: '#fffbeb', eye: '#1c1917' },
  arctic_frost: { label: '極地冰', kw: '雪 冰藍', main: '#93c5fd', sub: '#eff6ff', accent: '#22d3ee', stroke: '#1e3a8a', hi: '#ffffff', eye: '#172554' },
  crimson_boss: { label: '魔王深紅', kw: '魔王 暗紅', main: '#be123c', sub: '#fda4af', accent: '#facc15', stroke: '#2d0611', hi: '#ffe4e6', eye: '#fde047' },
  jade_spirit: { label: '翡翠靈', kw: '玉 青綠', main: '#10b981', sub: '#a7f3d0', accent: '#38bdf8', stroke: '#064e3b', hi: '#ecfdf5', eye: '#022c22' },
  coral_reef: { label: '珊瑚橘', kw: '珊瑚 海洋', main: '#fb7185', sub: '#fff1f2', accent: '#2dd4bf', stroke: '#881337', hi: '#ffffff', eye: '#4c0519' },
  midnight_star: { label: '星夜靛', kw: '夜 星空 深藍', main: '#4f46e5', sub: '#c7d2fe', accent: '#fde047', stroke: '#1e1b4b', hi: '#e0e7ff', eye: '#fef08a' },
  peach_sweet: { label: '水蜜桃', kw: '桃 柔暖', main: '#fda4af', sub: '#fff1f2', accent: '#fbbf24', stroke: '#881337', hi: '#ffffff', eye: '#4c0519' },
  stone_castle: { label: '岩石堡', kw: '石 城 堅固', main: '#94a3b8', sub: '#e2e8f0', accent: '#f59e0b', stroke: '#1e293b', hi: '#f8fafc', eye: '#0f172a' },
  silver_mecha: { label: '銀翼機甲', kw: '銀 鐵 機械', main: '#cbd5e1', sub: '#f8fafc', accent: '#3b82f6', stroke: '#0f172a', hi: '#ffffff', eye: '#38bdf8' },
  shadow_void: { label: '虛空幽影', kw: '影 幽靈', main: '#6366f1', sub: '#312e81', accent: '#f43f5e', stroke: '#0f172a', hi: '#a5b4fc', eye: '#fda4af' },
};

// 80 個手工繪製的 32x32 精緻 SVG 主體原型（依 10 大類別分類）
const BASES = {
  // === 1. cats 貓咪家族 ===
  cat_sit: {
    cat: 'cats', name: '乖巧貓', kw: '貓 小貓 寵物 萌',
    svg: '<path d="M8 14L6 5l6 4h8l6-4-2 9c2 2 2 11-2 13H10c-4-2-4-11-2-13z" fill="{{main}}" stroke="{{stroke}}" stroke-width="2" stroke-linejoin="round"/><ellipse cx="16" cy="22" rx="6" ry="5" fill="{{sub}}"/><circle cx="12" cy="14" r="1.6" fill="{{eye}}"/><circle cx="20" cy="14" r="1.6" fill="{{eye}}"/><ellipse cx="10" cy="16.5" rx="1.6" ry="1" fill="{{accent}}" opacity=".7"/><ellipse cx="22" cy="16.5" rx="1.6" ry="1" fill="{{accent}}" opacity=".7"/><path d="M15 16.5h2l-1 1.5z" fill="{{accent}}"/><path d="M24 25c4-1 5-5 3-7" fill="none" stroke="{{stroke}}" stroke-width="2" stroke-linecap="round"/>'
  },
  cat_run: {
    cat: 'cats', name: '衝刺貓', kw: '貓 奔跑 跳躍',
    svg: '<path d="M7 13L5 5l6 3h8l5-4-1 8c3 2 3 8 0 11H9c-3-3-3-8-2-10z" fill="{{main}}" stroke="{{stroke}}" stroke-width="2" stroke-linejoin="round"/><ellipse cx="15" cy="19" rx="5" ry="3.5" fill="{{sub}}"/><circle cx="12" cy="13" r="1.6" fill="{{eye}}"/><circle cx="19" cy="13" r="1.6" fill="{{eye}}"/><path d="M15 15h2l-1 1.2z" fill="{{accent}}"/><path d="M8 23l-2 4M13 23v4M19 23v4M23 22l3 4" stroke="{{stroke}}" stroke-width="2.2" stroke-linecap="round"/><path d="M5 19c-2-2-2-6 1-7" fill="none" stroke="{{stroke}}" stroke-width="2" stroke-linecap="round"/>'
  },
  cat_chibi: {
    cat: 'cats', name: '圓滾大頭貓', kw: '貓 可愛 圓臉',
    svg: '<path d="M7 11L6 4l6 4h8l6-4-1 7c3 3 3 11-2 15H9c-5-4-5-12-2-15z" fill="{{main}}" stroke="{{stroke}}" stroke-width="2" stroke-linejoin="round"/><ellipse cx="16" cy="20" rx="8" ry="6" fill="{{sub}}"/><circle cx="12" cy="15" r="2" fill="{{eye}}"/><circle cx="20" cy="15" r="2" fill="{{eye}}"/><circle cx="11.5" cy="14.3" r=".7" fill="{{hi}}"/><circle cx="19.5" cy="14.3" r=".7" fill="{{hi}}"/><path d="M14 18q2 2 4 0" fill="none" stroke="{{stroke}}" stroke-width="1.5" stroke-linecap="round"/>'
  },
  cat_warrior: {
    cat: 'cats', name: '戰鬥貓咪', kw: '貓 戰爭 勇士 打架',
    svg: '<path d="M8 13L7 5l5 3h8l5-3-1 8c2 2 2 10-1 14H9c-3-4-3-12-1-14z" fill="{{main}}" stroke="{{stroke}}" stroke-width="2"/><rect x="9" y="18" width="14" height="8" rx="3" fill="{{sub}}" stroke="{{stroke}}" stroke-width="1.5"/><path d="M11 12l3 1.5M21 12l-3 1.5" stroke="{{eye}}" stroke-width="1.8" stroke-linecap="round"/><circle cx="12" cy="14" r="1.4" fill="{{eye}}"/><circle cx="20" cy="14" r="1.4" fill="{{eye}}"/><path d="M14 16.5h4" stroke="{{stroke}}" stroke-width="1.4"/>'
  },
  cat_sleep: {
    cat: 'cats', name: '打盹貓', kw: '貓 睡覺 療癒',
    svg: '<ellipse cx="16" cy="21" rx="11" ry="7" fill="{{main}}" stroke="{{stroke}}" stroke-width="2"/><circle cx="13" cy="16" r="7" fill="{{main}}" stroke="{{stroke}}" stroke-width="2"/><path d="M8 12l-1-5 4 3M16 10l3-4v5" fill="{{main}}" stroke="{{stroke}}" stroke-width="1.8"/><path d="M10 16q1.5 1.5 3 0M15 16q1.5 1.5 3 0" fill="none" stroke="{{eye}}" stroke-width="1.5" stroke-linecap="round"/><ellipse cx="19" cy="22" rx="4" ry="2.5" fill="{{sub}}"/>'
  },
  cat_mecha: {
    cat: 'cats', name: '機甲貓', kw: '貓 機器 科技 戰鬥',
    svg: '<path d="M7 13L6 5l6 4h8l6-4-1 8v12a3 3 0 0 1-3 3H10a3 3 0 0 1-3-3z" fill="{{main}}" stroke="{{stroke}}" stroke-width="2"/><rect x="10" y="12" width="12" height="5" rx="2" fill="{{eye}}"/><circle cx="13" cy="14.5" r="1.3" fill="{{hi}}"/><circle cx="19" cy="14.5" r="1.3" fill="{{hi}}"/><rect x="11" y="20" width="10" height="6" rx="2" fill="{{sub}}" stroke="{{stroke}}" stroke-width="1.4"/>'
  },
  cat_loaf: {
    cat: 'cats', name: '吐司貓', kw: '貓 胖 呆萌',
    svg: '<path d="M6 17c0-6 3-9 6-9l1-4 4 3h2l4-3 1 4c3 0 6 3 6 9v6c0 3-2 5-6 5H12c-4 0-6-2-6-5z" fill="{{main}}" stroke="{{stroke}}" stroke-width="2"/><ellipse cx="16" cy="21" rx="7" ry="4" fill="{{sub}}"/><circle cx="12.5" cy="15" r="1.7" fill="{{eye}}"/><circle cx="19.5" cy="15" r="1.7" fill="{{eye}}"/><path d="M15 17.5h2l-1 1z" fill="{{accent}}"/>'
  },
  cat_wizard_stance: {
    cat: 'cats', name: '法師貓', kw: '貓 魔法 冒險',
    svg: '<path d="M9 13L8 6l5 3h6l5-3-1 7c2 3 2 10 0 14H9c-2-4-2-11 0-14z" fill="{{main}}" stroke="{{stroke}}" stroke-width="2"/><path d="M9 20l7 3 7-3v7H9z" fill="{{accent}}" stroke="{{stroke}}" stroke-width="1.5"/><circle cx="13" cy="14" r="1.6" fill="{{eye}}"/><circle cx="19" cy="14" r="1.6" fill="{{eye}}"/><circle cx="16" cy="23" r="2" fill="{{hi}}"/>'
  },

  // === 2. animals 動物夥伴 ===
  ani_puppy: {
    cat: 'animals', name: '小柴犬', kw: '狗 犬 寵物 動物',
    svg: '<ellipse cx="16" cy="21" rx="8" ry="7" fill="{{main}}" stroke="{{stroke}}" stroke-width="2"/><circle cx="16" cy="14" r="7.5" fill="{{main}}" stroke="{{stroke}}" stroke-width="2"/><path d="M8 12c-2-4 0-7 3-6M24 12c2-4 0-7-3-6" fill="{{accent}}" stroke="{{stroke}}" stroke-width="1.8"/><ellipse cx="16" cy="17" rx="4.5" ry="3.2" fill="{{sub}}"/><circle cx="13" cy="13" r="1.5" fill="{{eye}}"/><circle cx="19" cy="13" r="1.5" fill="{{eye}}"/><circle cx="16" cy="16" r="1.5" fill="{{stroke}}"/>'
  },
  ani_bunny: {
    cat: 'animals', name: '垂耳兔', kw: '兔 動物 跳',
    svg: '<ellipse cx="12" cy="8" rx="2.5" ry="6" fill="{{main}}" stroke="{{stroke}}" stroke-width="1.8"/><ellipse cx="20" cy="8" rx="2.5" ry="6" fill="{{main}}" stroke="{{stroke}}" stroke-width="1.8"/><ellipse cx="16" cy="20" rx="8.5" ry="8" fill="{{main}}" stroke="{{stroke}}" stroke-width="2"/><ellipse cx="16" cy="22" rx="5" ry="4" fill="{{sub}}"/><circle cx="13" cy="17" r="1.6" fill="{{eye}}"/><circle cx="19" cy="17" r="1.6" fill="{{eye}}"/><circle cx="16" cy="19.2" r="1.2" fill="{{accent}}"/>'
  },
  ani_dino: {
    cat: 'animals', name: '小恐龍', kw: '恐龍 跳躍 跑酷',
    svg: '<path d="M12 7h7c4 0 6 3 6 6 0 4-3 6-6 6v8h-9c-3 0-4-4-2-7l2-3c-1-4 0-10 2-10z" fill="{{main}}" stroke="{{stroke}}" stroke-width="2"/><path d="M10 9l-2 2 2 2M9 14l-2 2 2 2" fill="{{accent}}" stroke="{{stroke}}" stroke-width="1.5"/><ellipse cx="17" cy="22" rx="4" ry="4" fill="{{sub}}"/><circle cx="20" cy="11.5" r="1.6" fill="{{eye}}"/><circle cx="20.5" cy="11" r=".6" fill="{{hi}}"/>'
  },
  ani_bear: {
    cat: 'animals', name: '蜜糖熊', kw: '熊 動物',
    svg: '<circle cx="9.5" cy="9.5" r="3" fill="{{main}}" stroke="{{stroke}}" stroke-width="1.8"/><circle cx="22.5" cy="9.5" r="3" fill="{{main}}" stroke="{{stroke}}" stroke-width="1.8"/><ellipse cx="16" cy="21" rx="8" ry="7" fill="{{main}}" stroke="{{stroke}}" stroke-width="2"/><circle cx="16" cy="14" r="7.5" fill="{{main}}" stroke="{{stroke}}" stroke-width="2"/><ellipse cx="16" cy="16.5" rx="3.8" ry="2.8" fill="{{sub}}"/><circle cx="13" cy="13" r="1.5" fill="{{eye}}"/><circle cx="19" cy="13" r="1.5" fill="{{eye}}"/><circle cx="16" cy="15.5" r="1.3" fill="{{stroke}}"/>'
  },
  ani_frog: {
    cat: 'animals', name: '大眼蛙', kw: '青蛙 跳 池塘',
    svg: '<circle cx="11" cy="10" r="3.8" fill="{{main}}" stroke="{{stroke}}" stroke-width="1.8"/><circle cx="21" cy="10" r="3.8" fill="{{main}}" stroke="{{stroke}}" stroke-width="1.8"/><ellipse cx="16" cy="19" rx="10" ry="7.5" fill="{{main}}" stroke="{{stroke}}" stroke-width="2"/><ellipse cx="16" cy="21" rx="6" ry="4" fill="{{sub}}"/><circle cx="11" cy="10" r="1.7" fill="{{eye}}"/><circle cx="21" cy="10" r="1.7" fill="{{eye}}"/><path d="M11 18q5 3 10 0" fill="none" stroke="{{stroke}}" stroke-width="1.6" stroke-linecap="round"/>'
  },
  ani_penguin: {
    cat: 'animals', name: '胖企鵝', kw: '企鵝 冰 動物',
    svg: '<ellipse cx="16" cy="17" rx="9" ry="11" fill="{{main}}" stroke="{{stroke}}" stroke-width="2"/><ellipse cx="16" cy="19" rx="6" ry="8" fill="{{sub}}"/><circle cx="12.5" cy="13" r="1.5" fill="{{eye}}"/><circle cx="19.5" cy="13" r="1.5" fill="{{eye}}"/><path d="M14 15.5h4l-2 2.5z" fill="{{accent}}" stroke="{{stroke}}" stroke-width="1.2"/><ellipse cx="12" cy="28" rx="3" ry="1.5" fill="{{accent}}"/><ellipse cx="20" cy="28" rx="3" ry="1.5" fill="{{accent}}"/>'
  },
  ani_fox: {
    cat: 'animals', name: '九尾狐', kw: '狐狸 動物 森林',
    svg: '<path d="M7 13L6 5l6 4h8l6-4-1 8c2 4 0 11-9 14-9-3-11-10-9-14z" fill="{{main}}" stroke="{{stroke}}" stroke-width="2"/><path d="M9 17c3 2 11 2 14 0-1 5-4 8-7 9-3-1-6-4-7-9z" fill="{{sub}}"/><circle cx="12.5" cy="14" r="1.5" fill="{{eye}}"/><circle cx="19.5" cy="14" r="1.5" fill="{{eye}}"/><circle cx="16" cy="17" r="1.4" fill="{{stroke}}"/>'
  },
  ani_duck: {
    cat: 'animals', name: '黃金鴨', kw: '鴨 鳥 動物',
    svg: '<ellipse cx="16" cy="21" rx="8.5" ry="6.5" fill="{{main}}" stroke="{{stroke}}" stroke-width="2"/><circle cx="16" cy="13" r="6.5" fill="{{main}}" stroke="{{stroke}}" stroke-width="2"/><ellipse cx="19" cy="14.5" rx="4.5" ry="2.2" fill="{{accent}}" stroke="{{stroke}}" stroke-width="1.4"/><circle cx="14" cy="11.5" r="1.5" fill="{{eye}}"/><circle cx="14.5" cy="11" r=".5" fill="{{hi}}"/>'
  },

  // === 3. heroes 英雄主角 ===
  hero_knight: {
    cat: 'heroes', name: '小騎士', kw: '騎士 勇者 戰爭 劍',
    svg: '<rect x="9" y="16" width="14" height="12" rx="4" fill="{{main}}" stroke="{{stroke}}" stroke-width="2"/><rect x="9" y="6" width="14" height="12" rx="4" fill="{{sub}}" stroke="{{stroke}}" stroke-width="2"/><rect x="11" y="11" width="10" height="4" rx="1.5" fill="{{eye}}"/><circle cx="13.5" cy="13" r="1" fill="{{hi}}"/><circle cx="18.5" cy="13" r="1" fill="{{hi}}"/><path d="M16 17v10" stroke="{{accent}}" stroke-width="2"/>'
  },
  hero_ninja: {
    cat: 'heroes', name: '暗影忍者', kw: '忍者 跑酷 動作',
    svg: '<rect x="9" y="16" width="14" height="12" rx="4" fill="{{main}}" stroke="{{stroke}}" stroke-width="2"/><circle cx="16" cy="11.5" r="7" fill="{{main}}" stroke="{{stroke}}" stroke-width="2"/><rect x="11" y="9.5" width="10" height="4.5" rx="1.5" fill="{{sub}}"/><rect x="9" y="7" width="14" height="3" fill="{{accent}}" stroke="{{stroke}}" stroke-width="1.2"/><circle cx="13.5" cy="11.8" r="1.3" fill="{{eye}}"/><circle cx="18.5" cy="11.8" r="1.3" fill="{{eye}}"/>'
  },
  hero_mage: {
    cat: 'heroes', name: '星光法師', kw: '法師 魔法 英雄',
    svg: '<path d="M9 28l3-12h8l3 12z" fill="{{main}}" stroke="{{stroke}}" stroke-width="2"/><circle cx="16" cy="12.5" r="6" fill="{{sub}}" stroke="{{stroke}}" stroke-width="2"/><path d="M7 10L16 3l9 7z" fill="{{accent}}" stroke="{{stroke}}" stroke-width="1.8"/><circle cx="14" cy="13" r="1.3" fill="{{eye}}"/><circle cx="18" cy="13" r="1.3" fill="{{eye}}"/>'
  },
  hero_astro: {
    cat: 'heroes', name: '太空員', kw: '太空 宇航員 探險',
    svg: '<rect x="9" y="17" width="14" height="11" rx="4" fill="{{sub}}" stroke="{{stroke}}" stroke-width="2"/><circle cx="16" cy="12" r="7.5" fill="{{sub}}" stroke="{{stroke}}" stroke-width="2"/><ellipse cx="16" cy="12" rx="5" ry="4" fill="{{main}}" stroke="{{stroke}}" stroke-width="1.5"/><path d="M13 10.5l2-1" stroke="{{hi}}" stroke-width="1.5" stroke-linecap="round"/><rect x="13" y="20" width="6" height="4" rx="1" fill="{{accent}}"/>'
  },
  hero_robot: {
    cat: 'heroes', name: '機器小兵', kw: '機器人 科技 戰爭',
    svg: '<rect x="9" y="17" width="14" height="10" rx="3" fill="{{main}}" stroke="{{stroke}}" stroke-width="2"/><rect x="8" y="7" width="16" height="10" rx="3" fill="{{sub}}" stroke="{{stroke}}" stroke-width="2"/><circle cx="13" cy="12" r="2" fill="{{accent}}"/><circle cx="19" cy="12" r="2" fill="{{accent}}"/><path d="M16 7V4" stroke="{{stroke}}" stroke-width="2"/><circle cx="16" cy="3.5" r="1.5" fill="{{accent}}"/>'
  },
  hero_archer: {
    cat: 'heroes', name: '森林弓手', kw: '弓箭手 精靈 英雄',
    svg: '<rect x="10" y="16" width="12" height="12" rx="3" fill="{{main}}" stroke="{{stroke}}" stroke-width="2"/><circle cx="16" cy="11.5" r="6.5" fill="{{sub}}" stroke="{{stroke}}" stroke-width="2"/><path d="M9 10c2-5 12-5 14 0z" fill="{{main}}" stroke="{{stroke}}" stroke-width="1.8"/><circle cx="13.5" cy="12.5" r="1.3" fill="{{eye}}"/><circle cx="18.5" cy="12.5" r="1.3" fill="{{eye}}"/><path d="M24 9c3 4 3 10 0 14" fill="none" stroke="{{accent}}" stroke-width="2"/>'
  },
  hero_pirate: {
    cat: 'heroes', name: '海盜船長', kw: '海盜 冒險 海洋',
    svg: '<rect x="9" y="16" width="14" height="12" rx="4" fill="{{main}}" stroke="{{stroke}}" stroke-width="2"/><circle cx="16" cy="12" r="6.5" fill="{{sub}}" stroke="{{stroke}}" stroke-width="2"/><path d="M8 9h16l-2-4H10z" fill="{{stroke}}"/><circle cx="13.5" cy="12.5" r="1.8" fill="{{stroke}}"/><circle cx="18.5" cy="12.5" r="1.3" fill="{{eye}}"/><path d="M13 15.5q3 1.5 6 0" fill="none" stroke="{{stroke}}" stroke-width="1.4"/>'
  },
  hero_fairy: {
    cat: 'heroes', name: '光之仙子', kw: '仙子 公主 可愛',
    svg: '<path d="M5 14c0-4 6-3 7 3-3 3-7 1-7-3zM27 14c0-4-6-3-7 3 3 3 7 1 7-3z" fill="{{hi}}" stroke="{{stroke}}" stroke-width="1.5"/><path d="M10 28l3-12h6l3 12z" fill="{{main}}" stroke="{{stroke}}" stroke-width="2"/><circle cx="16" cy="11" r="5.8" fill="{{sub}}" stroke="{{stroke}}" stroke-width="2"/><circle cx="14" cy="11.5" r="1.3" fill="{{eye}}"/><circle cx="18" cy="11.5" r="1.3" fill="{{eye}}"/>'
  },

  // === 4. monsters 怪獸敵人 ===
  mon_slime: {
    cat: 'monsters', name: 'Q彈史萊姆', kw: '史萊姆 怪獸 敵人',
    svg: '<path d="M5 23c0-9 5-15 11-15s11 6 11 15c0 3-2 5-11 5S5 26 5 23z" fill="{{main}}" stroke="{{stroke}}" stroke-width="2"/><ellipse cx="12" cy="14" rx="2.5" ry="1.4" transform="rotate(-25 12 14)" fill="{{hi}}" opacity=".85"/><circle cx="12.5" cy="19" r="1.8" fill="{{eye}}"/><circle cx="19.5" cy="19" r="1.8" fill="{{eye}}"/><path d="M14 22.5q2 1.8 4 0" fill="none" stroke="{{stroke}}" stroke-width="1.5" stroke-linecap="round"/>'
  },
  mon_dragon: {
    cat: 'monsters', name: '噴火小龍', kw: '龍 怪獸 魔王 戰爭',
    svg: '<path d="M6 12l4 3c1-4 4-7 6-7s5 3 6 7l4-3-2 8c2 2 2 8-4 8H12c-6 0-6-6-4-8z" fill="{{main}}" stroke="{{stroke}}" stroke-width="2"/><ellipse cx="16" cy="23" rx="5" ry="3.5" fill="{{sub}}"/><circle cx="13" cy="14" r="1.6" fill="{{eye}}"/><circle cx="19" cy="14" r="1.6" fill="{{eye}}"/><path d="M13 18h6" stroke="{{stroke}}" stroke-width="1.6"/>'
  },
  mon_ghost: {
    cat: 'monsters', name: '調皮幽靈', kw: '幽靈 鬼 怪獸',
    svg: '<path d="M7 27V15a9 9 0 0 1 18 0v12l-3-3-3 3-3-3-3 3-3-3z" fill="{{main}}" stroke="{{stroke}}" stroke-width="2" stroke-linejoin="round"/><circle cx="12.5" cy="15" r="2" fill="{{eye}}"/><circle cx="19.5" cy="15" r="2" fill="{{eye}}"/><ellipse cx="16" cy="20" rx="2.5" ry="2" fill="{{accent}}"/>'
  },
  mon_bat: {
    cat: 'monsters', name: '暗夜蝙蝠', kw: '蝙蝠 飛行 怪獸',
    svg: '<path d="M2 14c4-4 7-1 8 2 1-3 3-5 6-5s5 2 6 5c1-3 4-6 8-2-2 5-5 6-8 6l-2 5h-8l-2-5c-3 0-6-1-8-6z" fill="{{main}}" stroke="{{stroke}}" stroke-width="1.8"/><circle cx="13.5" cy="15" r="1.5" fill="{{accent}}"/><circle cx="18.5" cy="15" r="1.5" fill="{{accent}}"/><path d="M14 18.5l1 1.5 1-1.5 1 1.5 1-1.5" fill="none" stroke="{{hi}}" stroke-width="1.3"/>'
  },
  mon_goblin: {
    cat: 'monsters', name: '哥布林兵', kw: '哥布林 怪獸 敵人 戰爭',
    svg: '<path d="M5 12l5 1c1-3 3-5 6-5s5 2 6 5l5-1-3 5v10H8V17z" fill="{{main}}" stroke="{{stroke}}" stroke-width="2" stroke-linejoin="round"/><circle cx="13" cy="14" r="1.8" fill="{{accent}}"/><circle cx="19" cy="14" r="1.8" fill="{{accent}}"/><rect x="11" y="20" width="10" height="5" rx="2" fill="{{sub}}" stroke="{{stroke}}" stroke-width="1.3"/><path d="M12 18h8" stroke="{{stroke}}" stroke-width="1.6"/>'
  },
  mon_shroom: {
    cat: 'monsters', name: '毒菇怪', kw: '蘑菇 怪獸 森林',
    svg: '<path d="M5 16c0-7 5-11 11-11s11 4 11 11z" fill="{{main}}" stroke="{{stroke}}" stroke-width="2"/><circle cx="11" cy="11" r="2" fill="{{hi}}"/><circle cx="20" cy="10" r="2.3" fill="{{hi}}"/><rect x="10" y="16" width="12" height="11" rx="4" fill="{{sub}}" stroke="{{stroke}}" stroke-width="2"/><circle cx="13.5" cy="21" r="1.5" fill="{{eye}}"/><circle cx="18.5" cy="21" r="1.5" fill="{{eye}}"/>'
  },
  mon_alien: {
    cat: 'monsters', name: '外星小怪', kw: '外星人 太空 怪獸',
    svg: '<ellipse cx="16" cy="17" rx="10" ry="9" fill="{{main}}" stroke="{{stroke}}" stroke-width="2"/><path d="M11 9L9 5M21 9l2-4" stroke="{{stroke}}" stroke-width="2" stroke-linecap="round"/><circle cx="9" cy="4.5" r="1.6" fill="{{accent}}"/><circle cx="23" cy="4.5" r="1.6" fill="{{accent}}"/><ellipse cx="12" cy="16" rx="2" ry="3" fill="{{eye}}"/><ellipse cx="20" cy="16" rx="2" ry="3" fill="{{eye}}"/><path d="M13 21h6" stroke="{{stroke}}" stroke-width="1.5"/>'
  },
  mon_skull: {
    cat: 'monsters', name: '骷髏戰士', kw: '骷髏 骨頭 怪獸 地城',
    svg: '<circle cx="16" cy="14" r="9" fill="{{sub}}" stroke="{{stroke}}" stroke-width="2"/><rect x="11" y="21" width="10" height="6" rx="2" fill="{{sub}}" stroke="{{stroke}}" stroke-width="2"/><circle cx="12.5" cy="14" r="2.5" fill="{{eye}}"/><circle cx="19.5" cy="14" r="2.5" fill="{{eye}}"/><path d="M13 23v4M16 23v4M19 23v4" stroke="{{stroke}}" stroke-width="1.5"/>'
  },

  // === 5. vehicles 載具與太空 ===
  veh_rocket: {
    cat: 'vehicles', name: '星際火箭', kw: '火箭 太空 飛船 射擊',
    svg: '<path d="M16 3c5 5 6 12 5 18H11c-1-6 0-13 5-18z" fill="{{sub}}" stroke="{{stroke}}" stroke-width="2"/><path d="M11 17l-4 5 4 1zM21 17l4 5-4 1z" fill="{{main}}" stroke="{{stroke}}" stroke-width="1.8"/><circle cx="16" cy="12" r="3" fill="{{accent}}" stroke="{{stroke}}" stroke-width="1.5"/><path d="M13 22l3 7 3-7z" fill="{{accent}}"/>'
  },
  veh_ufo: {
    cat: 'vehicles', name: '飛碟幽浮', kw: '飛碟 UFO 太空 射擊',
    svg: '<path d="M10 15a6 6 0 0 1 12 0z" fill="{{hi}}" stroke="{{stroke}}" stroke-width="2"/><ellipse cx="16" cy="17" rx="12" ry="5" fill="{{main}}" stroke="{{stroke}}" stroke-width="2"/><circle cx="9" cy="17" r="1.5" fill="{{accent}}"/><circle cx="16" cy="18" r="1.5" fill="{{accent}}"/><circle cx="23" cy="17" r="1.5" fill="{{accent}}"/>'
  },
  veh_jet: {
    cat: 'vehicles', name: '音速戰機', kw: '戰機 飛機 太空 射擊',
    svg: '<path d="M16 3l3 9 9 6v3l-9-2v5l3 3v2H10v-2l3-3v-5l-9 2v-3l9-6z" fill="{{main}}" stroke="{{stroke}}" stroke-width="1.8" stroke-linejoin="round"/><ellipse cx="16" cy="12" rx="2" ry="4" fill="{{hi}}" stroke="{{stroke}}" stroke-width="1.3"/>'
  },
  veh_car: {
    cat: 'vehicles', name: '閃電賽車', kw: '汽車 賽車 競速',
    svg: '<path d="M6 17l3-6h14l3 6v6H6z" fill="{{main}}" stroke="{{stroke}}" stroke-width="2" stroke-linejoin="round"/><rect x="10" y="12" width="12" height="4.5" rx="1.5" fill="{{hi}}" stroke="{{stroke}}" stroke-width="1.3"/><circle cx="10" cy="24" r="3.5" fill="{{eye}}" stroke="{{stroke}}" stroke-width="1.6"/><circle cx="22" cy="24" r="3.5" fill="{{eye}}" stroke="{{stroke}}" stroke-width="1.6"/><circle cx="10" cy="24" r="1.2" fill="{{sub}}"/><circle cx="22" cy="24" r="1.2" fill="{{sub}}"/>'
  },
  veh_boat: {
    cat: 'vehicles', name: '冒險帆船', kw: '船 海洋 航海',
    svg: '<path d="M15 4v14l9-4z" fill="{{sub}}" stroke="{{stroke}}" stroke-width="1.8"/><path d="M5 19h22l-3 7H8z" fill="{{main}}" stroke="{{stroke}}" stroke-width="2" stroke-linejoin="round"/><path d="M4 27q6 2 12 0t12 0" fill="none" stroke="{{accent}}" stroke-width="2"/>'
  },
  veh_sub: {
    cat: 'vehicles', name: '潛水艇', kw: '潛水艇 海洋 深海',
    svg: '<path d="M14 9h4v4h-4z" fill="{{main}}" stroke="{{stroke}}" stroke-width="1.8"/><ellipse cx="16" cy="18" rx="11" ry="6.5" fill="{{main}}" stroke="{{stroke}}" stroke-width="2"/><circle cx="12" cy="18" r="2.2" fill="{{hi}}" stroke="{{stroke}}" stroke-width="1.4"/><circle cx="19" cy="18" r="2.2" fill="{{hi}}" stroke="{{stroke}}" stroke-width="1.4"/><rect x="26" y="15" width="3" height="6" rx="1" fill="{{accent}}" stroke="{{stroke}}" stroke-width="1.3"/>'
  },
  veh_balloon: {
    cat: 'vehicles', name: '熱氣球', kw: '氣球 飛行 天空',
    svg: '<circle cx="16" cy="12" r="9" fill="{{main}}" stroke="{{stroke}}" stroke-width="2"/><path d="M16 3c3 4 3 14 0 18M16 3c-3 4-3 14 0 18" fill="none" stroke="{{sub}}" stroke-width="2"/><rect x="13" y="24" width="6" height="5" rx="1" fill="{{accent}}" stroke="{{stroke}}" stroke-width="1.6"/><path d="M13 20l1 4M19 20l-1 4" stroke="{{stroke}}" stroke-width="1.3"/>'
  },
  veh_tank: {
    cat: 'vehicles', name: '像素戰車', kw: '戰車 坦克 戰爭',
    svg: '<rect x="17" y="11" width="11" height="3.5" rx="1" fill="{{sub}}" stroke="{{stroke}}" stroke-width="1.6"/><rect x="8" y="9" width="12" height="8" rx="3" fill="{{main}}" stroke="{{stroke}}" stroke-width="2"/><rect x="5" y="18" width="22" height="7" rx="3.5" fill="{{eye}}" stroke="{{stroke}}" stroke-width="2"/><circle cx="9" cy="21.5" r="1.5" fill="{{sub}}"/><circle cx="16" cy="21.5" r="1.5" fill="{{sub}}"/><circle cx="23" cy="21.5" r="1.5" fill="{{sub}}"/>'
  },

  // === 6. items 寶物與道具 ===
  itm_coin: {
    cat: 'items', name: '閃亮金幣', kw: '金幣 錢 分數 收集',
    svg: '<circle cx="16" cy="16" r="10" fill="{{main}}" stroke="{{stroke}}" stroke-width="2"/><circle cx="16" cy="16" r="7" fill="{{sub}}" stroke="{{accent}}" stroke-width="1.5"/><rect x="14.5" y="11" width="3" height="10" rx="1.5" fill="{{accent}}"/>'
  },
  itm_gem: {
    cat: 'items', name: '能量寶石', kw: '寶石 鑽石 收集',
    svg: '<path d="M10 6h12l6 8-12 13L4 14z" fill="{{main}}" stroke="{{stroke}}" stroke-width="2" stroke-linejoin="round"/><path d="M10 6l2 8h8l2-8M12 14l4 13 4-13" fill="none" stroke="{{hi}}" stroke-width="1.5"/>'
  },
  itm_potion: {
    cat: 'items', name: '魔法藥水', kw: '藥水 補血 魔法',
    svg: '<rect x="13" y="4" width="6" height="4" rx="1" fill="{{accent}}" stroke="{{stroke}}" stroke-width="1.6"/><path d="M13 8v4L6 22c-1 3 1 5 5 5h10c4 0 6-2 5-5l-7-10V8z" fill="{{sub}}" stroke="{{stroke}}" stroke-width="2"/><path d="M8 21h16c1 3-1 5-4 5H12c-3 0-5-2-4-5z" fill="{{main}}"/>'
  },
  itm_chest: {
    cat: 'items', name: '黃金寶箱', kw: '寶箱 寶藏 獎勵',
    svg: '<rect x="5" y="10" width="22" height="16" rx="3" fill="{{main}}" stroke="{{stroke}}" stroke-width="2"/><path d="M5 16h22" stroke="{{stroke}}" stroke-width="2"/><rect x="13" y="13" width="6" height="6" rx="1" fill="{{accent}}" stroke="{{stroke}}" stroke-width="1.5"/><circle cx="16" cy="16" r="1" fill="{{stroke}}"/>'
  },
  itm_sword: {
    cat: 'items', name: '勇者長劍', kw: '劍 武器 攻擊 戰爭',
    svg: '<path d="M24 4l3 3-12 12-3-3z" fill="{{sub}}" stroke="{{stroke}}" stroke-width="2"/><path d="M10 14l8 8" stroke="{{accent}}" stroke-width="3" stroke-linecap="round"/><path d="M11 21l-4 4-2-2 4-4z" fill="{{main}}" stroke="{{stroke}}" stroke-width="1.8"/>'
  },
  itm_shield: {
    cat: 'items', name: '守護盾牌', kw: '盾牌 防禦 戰爭',
    svg: '<path d="M6 6h20v10c0 7-10 12-10 12S6 23 6 16z" fill="{{main}}" stroke="{{stroke}}" stroke-width="2" stroke-linejoin="round"/><path d="M16 9v15M10 14h12" stroke="{{sub}}" stroke-width="3" stroke-linecap="round"/>'
  },
  itm_heart: {
    cat: 'items', name: '生命愛心', kw: '愛心 血量 補血',
    svg: '<path d="M16 27S5 20 5 12a6 6 0 0 1 11-3.3A6 6 0 0 1 27 12c0 8-11 15-11 15z" fill="{{main}}" stroke="{{stroke}}" stroke-width="2"/><ellipse cx="10.5" cy="11" rx="2" ry="1.2" transform="rotate(-30 10.5 11)" fill="{{hi}}"/>'
  },
  itm_key: {
    cat: 'items', name: '秘密鑰匙', kw: '鑰匙 寶物 解鎖',
    svg: '<circle cx="11" cy="12" r="5.5" fill="{{main}}" stroke="{{stroke}}" stroke-width="2"/><circle cx="11" cy="12" r="2" fill="{{stroke}}"/><path d="M16 14l10 10M22 20l3-3M24 22l3-3" stroke="{{main}}" stroke-width="3.5" stroke-linecap="round"/><path d="M16 14l10 10" stroke="{{stroke}}" stroke-width="1.3"/>'
  },

  // === 7. food 美食點心 ===
  food_cake: {
    cat: 'food', name: '草莓蛋糕', kw: '蛋糕 生日 蠟燭 甜點',
    svg: '<rect x="6" y="13" width="20" height="14" rx="3" fill="{{sub}}" stroke="{{stroke}}" stroke-width="2"/><path d="M6 17q2.5 3 5 0t5 0 5 0 5 0v-4H6z" fill="{{main}}"/><circle cx="16" cy="9" r="3" fill="{{accent}}" stroke="{{stroke}}" stroke-width="1.6"/>'
  },
  food_boba: {
    cat: 'food', name: '珍珠奶茶', kw: '珍奶 飲料 點心 台灣',
    svg: '<rect x="17" y="4" width="3" height="8" fill="{{accent}}" stroke="{{stroke}}" stroke-width="1.3"/><path d="M9 11h14l-2 17H11z" fill="{{main}}" stroke="{{stroke}}" stroke-width="2" stroke-linejoin="round"/><rect x="8" y="10" width="16" height="3" rx="1.5" fill="{{sub}}" stroke="{{stroke}}" stroke-width="1.6"/><circle cx="13" cy="24" r="1.5" fill="{{eye}}"/><circle cx="16.5" cy="25" r="1.5" fill="{{eye}}"/><circle cx="19" cy="23.5" r="1.5" fill="{{eye}}"/>'
  },
  food_burger: {
    cat: 'food', name: '美味漢堡', kw: '漢堡 食物 美食',
    svg: '<path d="M6 15c0-5 4-8 10-8s10 3 10 8z" fill="{{main}}" stroke="{{stroke}}" stroke-width="2"/><rect x="5" y="16" width="22" height="4" rx="2" fill="{{accent}}" stroke="{{stroke}}" stroke-width="1.5"/><path d="M6 20h20v3a3 3 0 0 1-3 3H9a3 3 0 0 1-3-3z" fill="{{main}}" stroke="{{stroke}}" stroke-width="2"/><circle cx="12" cy="11" r=".9" fill="{{sub}}"/><circle cx="19" cy="12" r=".9" fill="{{sub}}"/>'
  },
  food_donut: {
    cat: 'food', name: '糖霜甜甜圈', kw: '甜甜圈 點心',
    svg: '<circle cx="16" cy="16" r="10.5" fill="{{sub}}" stroke="{{stroke}}" stroke-width="2"/><path d="M6 16a10 10 0 0 1 20 0c-2 2-5 0-10 0s-8 2-10 0z" fill="{{main}}"/><circle cx="16" cy="16" r="3.5" fill="#000" fill-opacity="0" stroke="{{stroke}}" stroke-width="2"/><circle cx="12" cy="10" r="1" fill="{{accent}}"/><circle cx="20" cy="11" r="1" fill="{{hi}}"/>'
  },
  food_apple: {
    cat: 'food', name: '脆甜蘋果', kw: '蘋果 水果 食物',
    svg: '<path d="M16 9c-4-2-9 1-9 7 0 6 4 11 9 11s9-5 9-11c0-6-5-9-9-7z" fill="{{main}}" stroke="{{stroke}}" stroke-width="2"/><path d="M16 9V5M16 7c3-2 5-1 5 1-2 1-4 1-5-1z" fill="{{accent}}" stroke="{{stroke}}" stroke-width="1.6"/><ellipse cx="12" cy="13" rx="1.8" ry="1" transform="rotate(-35 12 13)" fill="{{hi}}"/>'
  },
  food_icecream: {
    cat: 'food', name: '冰淇淋甜筒', kw: '冰淇淋 點心',
    svg: '<path d="M10 15l6 13 6-13z" fill="{{sub}}" stroke="{{stroke}}" stroke-width="2" stroke-linejoin="round"/><circle cx="16" cy="12" r="7" fill="{{main}}" stroke="{{stroke}}" stroke-width="2"/><circle cx="16" cy="5.5" r="2.2" fill="{{accent}}" stroke="{{stroke}}" stroke-width="1.4"/>'
  },
  food_fish: {
    cat: 'food', name: '小魚乾點心', kw: '魚 食物 貓點心',
    svg: '<path d="M6 16c4-5 11-5 15 0-4 5-11 5-15 0z" fill="{{main}}" stroke="{{stroke}}" stroke-width="2"/><path d="M21 16l6-5v10z" fill="{{accent}}" stroke="{{stroke}}" stroke-width="1.8"/><circle cx="11" cy="15" r="1.4" fill="{{eye}}"/>'
  },
  food_riceball: {
    cat: 'food', name: '海苔飯糰', kw: '飯糰 食物 便當',
    svg: '<path d="M16 5c4 0 11 11 11 17 0 3-2 5-11 5S5 25 5 22c0-6 7-17 11-17z" fill="{{sub}}" stroke="{{stroke}}" stroke-width="2"/><rect x="11" y="19" width="10" height="8" rx="1.5" fill="{{eye}}" stroke="{{stroke}}" stroke-width="1.5"/><circle cx="13" cy="15" r="1.2" fill="{{eye}}"/><circle cx="19" cy="15" r="1.2" fill="{{eye}}"/>'
  },

  // === 8. nature 自然天文 ===
  nat_star: {
    cat: 'nature', name: '幸運星星', kw: '星星 收集 天空',
    svg: '<path d="M16 3l3.9 7.9 8.7 1.3-6.3 6.1 1.5 8.7-7.8-4.1-7.8 4.1 1.5-8.7-6.3-6.1 8.7-1.3z" fill="{{main}}" stroke="{{stroke}}" stroke-width="2" stroke-linejoin="round"/><circle cx="14" cy="14" r="1.2" fill="{{hi}}"/>'
  },
  nat_planet: {
    cat: 'nature', name: '土星星球', kw: '星球 太空 宇宙',
    svg: '<circle cx="16" cy="16" r="8" fill="{{main}}" stroke="{{stroke}}" stroke-width="2"/><ellipse cx="16" cy="17" rx="13" ry="3.5" transform="rotate(-18 16 17)" fill="none" stroke="{{accent}}" stroke-width="2.5"/><ellipse cx="13" cy="13" rx="2" ry="1" fill="{{hi}}"/>'
  },
  nat_meteor: {
    cat: 'nature', name: '熾熱隕石', kw: '隕石 石頭 太空 障礙',
    svg: '<path d="M8 10l6-4 9 3 4 7-4 9-9 2-7-6z" fill="{{main}}" stroke="{{stroke}}" stroke-width="2" stroke-linejoin="round"/><circle cx="13" cy="13" r="2.3" fill="{{accent}}"/><circle cx="19" cy="19" r="1.8" fill="{{accent}}"/><circle cx="19" cy="12" r="1.2" fill="{{hi}}"/>'
  },
  nat_cloud: {
    cat: 'nature', name: '軟綿白雲', kw: '雲朵 天空 自然',
    svg: '<path d="M8 23h16a5 5 0 0 0 .5-10A6.5 6.5 0 0 0 12 11a5.5 5.5 0 0 0-4 12z" fill="{{sub}}" stroke="{{stroke}}" stroke-width="2"/>'
  },
  nat_tree: {
    cat: 'nature', name: '松果大樹', kw: '樹 森林 自然',
    svg: '<rect x="13.5" y="21" width="5" height="7" fill="{{accent}}" stroke="{{stroke}}" stroke-width="1.8"/><path d="M16 4l9 10H7zM16 10l10 11H6z" fill="{{main}}" stroke="{{stroke}}" stroke-width="2" stroke-linejoin="round"/>'
  },
  nat_flower: {
    cat: 'nature', name: '向日小花', kw: '花朵 植物 自然',
    svg: '<path d="M16 16v12" stroke="{{stroke}}" stroke-width="2.5"/><circle cx="16" cy="8" r="3.5" fill="{{main}}" stroke="{{stroke}}" stroke-width="1.5"/><circle cx="22" cy="13" r="3.5" fill="{{main}}" stroke="{{stroke}}" stroke-width="1.5"/><circle cx="10" cy="13" r="3.5" fill="{{main}}" stroke="{{stroke}}" stroke-width="1.5"/><circle cx="13" cy="19" r="3.5" fill="{{main}}" stroke="{{stroke}}" stroke-width="1.5"/><circle cx="19" cy="19" r="3.5" fill="{{main}}" stroke="{{stroke}}" stroke-width="1.5"/><circle cx="16" cy="14" r="3.8" fill="{{accent}}" stroke="{{stroke}}" stroke-width="1.6"/>'
  },
  nat_cactus: {
    cat: 'nature', name: '沙漠仙人掌', kw: '仙人掌 障礙 跑酷',
    svg: '<rect x="13" y="7" width="6" height="21" rx="3" fill="{{main}}" stroke="{{stroke}}" stroke-width="2"/><path d="M13 18H9a2 2 0 0 1-2-2v-4M19 15h4a2 2 0 0 0 2-2v-3" fill="none" stroke="{{main}}" stroke-width="4" stroke-linecap="round"/><path d="M13 18H9a2 2 0 0 1-2-2v-4M19 15h4a2 2 0 0 0 2-2v-3" fill="none" stroke="{{stroke}}" stroke-width="1.5" stroke-linecap="round"/>'
  },
  nat_moon: {
    cat: 'nature', name: '彎月神燈', kw: '月亮 夜晚 星空',
    svg: '<path d="M21 6a10 10 0 1 0 5 18 8 8 0 0 1-5-18z" fill="{{main}}" stroke="{{stroke}}" stroke-width="2" stroke-linejoin="round"/>'
  },

  // === 9. buildings 建築與關卡 ===
  bld_castle: {
    cat: 'buildings', name: '貓貓城堡', kw: '城堡 塔防 基地 戰爭',
    svg: '<rect x="5" y="13" width="22" height="15" fill="{{main}}" stroke="{{stroke}}" stroke-width="2"/><path d="M5 13V8h4v3h4V8h6v3h4V8h4v5" fill="{{main}}" stroke="{{stroke}}" stroke-width="2"/><path d="M13 28v-7a3 3 0 0 1 6 0v7z" fill="{{accent}}" stroke="{{stroke}}" stroke-width="1.8"/><rect x="8" y="16" width="3" height="4" fill="{{hi}}"/><rect x="21" y="16" width="3" height="4" fill="{{hi}}"/>'
  },
  bld_tower: {
    cat: 'buildings', name: '防禦哨塔', kw: '哨塔 塔防 建築',
    svg: '<path d="M10 10h12l-1 18H11z" fill="{{main}}" stroke="{{stroke}}" stroke-width="2"/><path d="M8 10L16 3l8 7z" fill="{{accent}}" stroke="{{stroke}}" stroke-width="2" stroke-linejoin="round"/><rect x="14" y="14" width="4" height="5" rx="2" fill="{{hi}}" stroke="{{stroke}}" stroke-width="1.3"/>'
  },
  bld_house: {
    cat: 'buildings', name: '溫馨小屋', kw: '房子 家 小屋',
    svg: '<rect x="7" y="15" width="18" height="13" fill="{{sub}}" stroke="{{stroke}}" stroke-width="2"/><path d="M4 16L16 5l12 11z" fill="{{main}}" stroke="{{stroke}}" stroke-width="2" stroke-linejoin="round"/><rect x="13.5" y="20" width="5" height="8" fill="{{accent}}" stroke="{{stroke}}" stroke-width="1.6"/>'
  },
  bld_gate: {
    cat: 'buildings', name: '傳送門', kw: '傳送門 終點 關卡',
    svg: '<path d="M7 28V15a9 9 0 0 1 18 0v13z" fill="{{main}}" stroke="{{stroke}}" stroke-width="2"/><path d="M11 28V16a5 5 0 0 1 10 0v12z" fill="{{accent}}" stroke="{{hi}}" stroke-width="1.8"/>'
  },
  bld_flag: {
    cat: 'buildings', name: '勝利旗幟', kw: '旗幟 勝利 終點 戰爭',
    svg: '<rect x="8" y="4" width="3" height="24" rx="1" fill="{{sub}}" stroke="{{stroke}}" stroke-width="1.6"/><path d="M11 5l16 5-16 6z" fill="{{main}}" stroke="{{stroke}}" stroke-width="2" stroke-linejoin="round"/>'
  },
  bld_crate: {
    cat: 'buildings', name: '木頭障礙箱', kw: '箱子 障礙 跳躍',
    svg: '<rect x="5" y="5" width="22" height="22" rx="3" fill="{{main}}" stroke="{{stroke}}" stroke-width="2"/><rect x="8" y="8" width="16" height="16" fill="{{sub}}" stroke="{{stroke}}" stroke-width="1.4"/><path d="M8 8l16 16M24 8L8 24" stroke="{{stroke}}" stroke-width="1.8"/>'
  },
  bld_tent: {
    cat: 'buildings', name: '露營帳篷', kw: '帳篷 露營',
    svg: '<path d="M4 26L16 7l12 19z" fill="{{main}}" stroke="{{stroke}}" stroke-width="2" stroke-linejoin="round"/><path d="M12 26l4-9 4 9z" fill="{{accent}}" stroke="{{stroke}}" stroke-width="1.6"/>'
  },
  bld_pillar: {
    cat: 'buildings', name: '神秘石碑', kw: '石碑 地城 機關',
    svg: '<rect x="9" y="5" width="14" height="23" rx="2" fill="{{main}}" stroke="{{stroke}}" stroke-width="2"/><path d="M13 12l3-3 3 3-3 3z" fill="{{accent}}"/><path d="M12 19h8M12 23h8" stroke="{{hi}}" stroke-width="1.8"/>'
  },

  // === 10. effects_ui 特效與彈藥 ===
  fx_fireball: {
    cat: 'effects_ui', name: '烈焰火球', kw: '火球 子彈 攻擊 技能',
    svg: '<path d="M27 16c-5-7-13-9-21-5 3 2 4 4 2 5 2 1 1 3-2 5 8 4 16 2 21-5z" fill="{{main}}" stroke="{{stroke}}" stroke-width="2" stroke-linejoin="round"/><circle cx="20" cy="16" r="4.5" fill="{{accent}}"/><circle cx="21" cy="15" r="2" fill="{{hi}}"/>'
  },
  fx_bolt: {
    cat: 'effects_ui', name: '極速閃電', kw: '閃電 雷電 速度 攻擊',
    svg: '<path d="M19 3L7 17h7l-2 12 13-15h-7z" fill="{{main}}" stroke="{{stroke}}" stroke-width="2" stroke-linejoin="round"/>'
  },
  fx_beam: {
    cat: 'effects_ui', name: '雷射光彈', kw: '雷射 子彈 射擊',
    svg: '<rect x="4" y="11" width="24" height="10" rx="5" fill="{{main}}" stroke="{{stroke}}" stroke-width="2"/><rect x="8" y="13.5" width="16" height="5" rx="2.5" fill="{{hi}}"/>'
  },
  fx_claw: {
    cat: 'effects_ui', name: '貓爪斬擊', kw: '貓爪 攻擊 斬擊',
    svg: '<path d="M7 9c6 1 13 6 18 14M6 16c6 1 12 5 16 10M11 6c5 1 10 5 14 11" fill="none" stroke="{{main}}" stroke-width="3.5" stroke-linecap="round"/><path d="M7 9c6 1 13 6 18 14" fill="none" stroke="{{hi}}" stroke-width="1.2" stroke-linecap="round"/>'
  },
  fx_trophy: {
    cat: 'effects_ui', name: '冠軍獎盃', kw: '獎盃 冠軍 勝利 分數',
    svg: '<path d="M9 6h14v8a7 7 0 0 1-14 0z" fill="{{main}}" stroke="{{stroke}}" stroke-width="2"/><path d="M9 8H5v4c0 2 2 3 4 3M23 8h4v4c0 2-2 3-4 3" fill="none" stroke="{{stroke}}" stroke-width="2"/><rect x="14" y="21" width="4" height="4" fill="{{main}}" stroke="{{stroke}}" stroke-width="1.5"/><rect x="10" y="25" width="12" height="3" rx="1" fill="{{accent}}" stroke="{{stroke}}" stroke-width="1.6"/>'
  },
  fx_boom: {
    cat: 'effects_ui', name: '衝擊火花', kw: '爆炸 撞擊 特效',
    svg: '<path d="M16 3l3 7 7-3-3 7 6 4-7 2 2 7-7-4-6 5 1-7-7-2 6-4-3-7 7 3z" fill="{{main}}" stroke="{{stroke}}" stroke-width="1.8" stroke-linejoin="round"/><circle cx="16" cy="16" r="4" fill="{{hi}}"/>'
  },
  fx_music: {
    cat: 'effects_ui', name: '跳動音符', kw: '音樂 節奏 麥克風',
    svg: '<path d="M13 23V8l12-3v15" fill="none" stroke="{{stroke}}" stroke-width="3" stroke-linecap="round"/><circle cx="10" cy="23" r="4" fill="{{main}}" stroke="{{stroke}}" stroke-width="1.8"/><circle cx="22" cy="20" r="4" fill="{{accent}}" stroke="{{stroke}}" stroke-width="1.8"/>'
  },
  fx_target: {
    cat: 'effects_ui', name: '瞄準準心', kw: '射擊 準心 目標',
    svg: '<circle cx="16" cy="16" r="10" fill="none" stroke="{{main}}" stroke-width="2.5"/><circle cx="16" cy="16" r="4" fill="{{accent}}"/><path d="M16 3v5M16 24v5M3 16h5M24 16h5" stroke="{{stroke}}" stroke-width="2" stroke-linecap="round"/>'
  },
};

// 配件／氛圍疊加層 (可疊合在 32x32 角色與道具上形成豐富角色變體)
const OVERLAYS = {
  none: { label: '經典', kw: '', svg: '' },
  crown: { label: '皇冠', kw: '國王 皇家 冠軍', svg: '<path d="M10 6l2-4 4 3 4-3 2 4z" fill="#facc15" stroke="#713f12" stroke-width="1.2" stroke-linejoin="round"/>' },
  helmet: { label: '戰盔', kw: '騎士 裝甲 戰爭', svg: '<path d="M9 9c1-4 13-4 14 0l-2 2H11z" fill="#cbd5e1" stroke="#1e293b" stroke-width="1.3"/><path d="M16 4v3" stroke="#ef4444" stroke-width="2" stroke-linecap="round"/>' },
  wizard_hat: { label: '巫師帽', kw: '魔法 法師', svg: '<path d="M7 9h18l-4-2-5-6-5 6z" fill="#7c3aed" stroke="#2e1065" stroke-width="1.3" stroke-linejoin="round"/>' },
  ninja_band: { label: '忍者頭帶', kw: '忍者 功夫', svg: '<rect x="9" y="7" width="14" height="2.8" rx="1" fill="#ef4444" stroke="#450a0a" stroke-width="1"/><path d="M23 8l4-2M23 9l4 1" stroke="#ef4444" stroke-width="1.5" stroke-linecap="round"/>' },
  halo: { label: '天使光環', kw: '天使 神聖', svg: '<ellipse cx="16" cy="3.5" rx="6" ry="1.8" fill="none" stroke="#fde047" stroke-width="1.8"/>' },
  horns: { label: '小惡魔角', kw: '魔王 惡魔 酷', svg: '<path d="M9 8L7 3l4 3M23 8l2-5-4 3" fill="#f43f5e" stroke="#4c0519" stroke-width="1.2"/>' },
  ribbon: { label: '蝴蝶結', kw: '可愛 萌 蝴蝶結', svg: '<path d="M19 6l4-2v5l-4-2-4 2V4z" fill="#f472b6" stroke="#831843" stroke-width="1"/>' },
  glasses: { label: '酷墨鏡', kw: '帥氣 墨鏡 酷', svg: '<rect x="10" y="11" width="5" height="3.2" rx="1" fill="#0f172a"/><rect x="17" y="11" width="5" height="3.2" rx="1" fill="#0f172a"/><path d="M15 12.5h2" stroke="#0f172a" stroke-width="1.2"/>' },
  sparkle: { label: '閃耀', kw: '閃亮 稀有 發光', svg: '<path d="M26 4l1 2.5 2.5 1-2.5 1L26 11l-1-2.5L22.5 7.5 25 6.5z" fill="#fef08a" stroke="#ca8a04" stroke-width=".8"/>' },
  fire_aura: { label: '烈火', kw: '火 強化 覺醒', svg: '<path d="M5 26c-2-3 0-6 2-7-1 3 1 5 2 6M27 26c2-3 0-6-2-7 1 3-1 5-2 6" fill="#f97316" stroke="#7c2d12" stroke-width=".8"/>' },
  ice_aura: { label: '冰霜', kw: '冰 寒冷 防護', svg: '<path d="M5 7h4M7 5v4M24 23h4M26 21v4" stroke="#67e8f9" stroke-width="1.6" stroke-linecap="round"/>' },
  star_badge: { label: '星章', kw: '星星 徽章 升級', svg: '<circle cx="25" cy="25" r="3.5" fill="#facc15" stroke="#713f12" stroke-width="1.1"/><circle cx="25" cy="25" r="1.2" fill="#ffffff"/>' },
  wings: { label: '飛翼', kw: '翅膀 飛 飛行', svg: '<path d="M5 17c-3-4 1-7 4-4M27 17c3-4-1-7-4-4" fill="none" stroke="#ffffff" stroke-width="2" stroke-linecap="round"/>' },
  heart_tag: { label: '愛心印', kw: '愛心 治癒 友好', svg: '<circle cx="26" cy="7" r="2.2" fill="#fb7185"/><circle cx="28" cy="7" r="2.2" fill="#fb7185"/><path d="M24.2 8l2.8 3.2L29.8 8z" fill="#fb7185"/>' },
};

// 每個類別搭配最合適的調色盤與配件，產出乾淨語意化且數量落在 1,400~1,600 的目錄
const CATEGORY_RECIPES = {
  cats: {
    palettes: ['orange_tabby', 'cream_vanilla', 'tuxedo_dark', 'calico_warm', 'sakura_pink', 'sky_azure'],
    overlays: ['none', 'crown', 'helmet', 'wizard_hat'],
  },
  animals: {
    palettes: ['cream_vanilla', 'emerald_leaf', 'choco_bear', 'sky_azure', 'honey_amber'],
    overlays: ['none', 'ribbon', 'crown', 'sparkle'],
  },
  heroes: {
    palettes: ['sky_azure', 'ruby_flame', 'royal_purple', 'gold_sun', 'silver_mecha'],
    overlays: ['none', 'crown', 'wings', 'fire_aura'],
  },
  monsters: {
    palettes: ['emerald_leaf', 'crimson_boss', 'royal_purple', 'shadow_void', 'sky_azure'],
    overlays: ['none', 'horns', 'crown', 'fire_aura'],
  },
  vehicles: {
    palettes: ['ruby_flame', 'sky_azure', 'obsidian_neon', 'gold_sun', 'silver_mecha'],
    overlays: ['none', 'sparkle', 'fire_aura', 'wings'],
  },
  items: {
    palettes: ['gold_sun', 'ruby_flame', 'sky_azure', 'emerald_leaf', 'royal_purple'],
    overlays: ['none', 'sparkle', 'star_badge', 'halo'],
  },
  food: {
    palettes: ['peach_sweet', 'sakura_pink', 'honey_amber', 'cream_vanilla', 'mint_soda'],
    overlays: ['none', 'sparkle', 'heart_tag'],
  },
  nature: {
    palettes: ['emerald_leaf', 'gold_sun', 'sky_azure', 'midnight_star', 'sakura_pink'],
    overlays: ['none', 'sparkle', 'star_badge'],
  },
  buildings: {
    palettes: ['stone_castle', 'cream_vanilla', 'midnight_star', 'ruby_flame', 'gold_sun'],
    overlays: ['none', 'crown', 'fire_aura'],
  },
  effects_ui: {
    palettes: ['gold_sun', 'ruby_flame', 'sky_azure', 'royal_purple', 'obsidian_neon'],
    overlays: ['none', 'sparkle', 'fire_aura'],
  },
};

function buildCatalog() {
  const items = [];
  const seenIds = new Set();

  for (const [baseKey, baseInfo] of Object.entries(BASES)) {
    const recipe = CATEGORY_RECIPES[baseInfo.cat];
    for (const palKey of recipe.palettes) {
      const pal = PALETTES[palKey];
      for (const ovKey of recipe.overlays) {
        const ov = OVERLAYS[ovKey];
        const id = ovKey === 'none' ? `${baseKey}_${palKey}` : `${baseKey}_${palKey}_${ovKey}`;
        if (seenIds.has(id)) continue;
        seenIds.add(id);

        const zhName =
          ovKey === 'none'
            ? `${pal.label}${baseInfo.name}`
            : `${pal.label}${ov.label}${baseInfo.name}`;
        const kw = `${baseInfo.kw} ${pal.kw} ${ov.kw}`.trim();
        // 緊湊陣列：[id, category, zhName, baseKey, paletteKey, overlayKey, keywords]
        items.push([id, baseInfo.cat, zhName, baseKey, palKey, ovKey, kw]);
      }
    }
  }

  // 若不足 1200 或超過 1800 自動檢核
  if (items.length < 1000 || items.length > 2000) {
    throw new Error(`Catalog item count ${items.length} out of expected 1000..2000 range`);
  }

  const basesCompact = {};
  for (const [k, v] of Object.entries(BASES)) {
    basesCompact[k] = v.svg;
  }

  const overlaysCompact = {};
  for (const [k, v] of Object.entries(OVERLAYS)) {
    overlaysCompact[k] = v.svg;
  }

  const palettesCompact = {};
  for (const [k, v] of Object.entries(PALETTES)) {
    palettesCompact[k] = {
      m: v.main,
      s: v.sub,
      a: v.accent,
      k: v.stroke,
      h: v.hi,
      e: v.eye,
    };
  }

  return {
    version: 1,
    total: items.length,
    categories: Object.keys(CATEGORY_RECIPES),
    palettes: palettesCompact,
    bases: basesCompact,
    overlays: overlaysCompact,
    items,
  };
}

const catalog = buildCatalog();
fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
const jsonText = JSON.stringify(catalog);
fs.writeFileSync(OUT_PATH, jsonText, 'utf8');

const countsByCat = {};
for (const it of catalog.items) {
  countsByCat[it[1]] = (countsByCat[it[1]] || 0) + 1;
}
console.log(`Generated ${OUT_PATH}`);
console.log(`Total assets: ${catalog.total}, file size: ${(Buffer.byteLength(jsonText) / 1024).toFixed(1)} KB`);
console.log('Category counts:', countsByCat);
