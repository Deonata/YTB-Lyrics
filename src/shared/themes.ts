import type { PipSettings } from './types';

/**
 * Un thème remplit les réglages d'apparence d'un coup ; ils restent ensuite
 * modifiables un par un. Rien ici n'est animé : cadres, dégradés et halos sont
 * peints une seule fois par le compositeur et n'entrent jamais dans la boucle
 * de rendu, qui ne touche qu'à la progression d'un mot par frame.
 */
/**
 * Volontairement sans `textAlign` ni `fontSize` : ce sont des préférences de
 * mise en place, propres à l'écran et à la taille de fenêtre de chacun. Un thème
 * qui les écrasait donnait l'impression de « tout remettre à zéro » à chaque essai.
 */
export type ThemeSettings = Pick<
  PipSettings,
  | 'backgroundColor'
  | 'textColor'
  | 'accentColor'
  | 'fontFamily'
  | 'fontWeight'
  | 'frameStyle'
  | 'textGlow'
  | 'dimOpacity'
  | 'cornerRadius'
  | 'opacity'
>;

export interface PipTheme {
  id: string;
  name: string;
  settings: ThemeSettings;
}

const SANS = '"Segoe UI Variable Display", "Segoe UI", Inter, system-ui, sans-serif';
const SERIF = 'Georgia, "Times New Roman", serif';
const MONO = '"Cascadia Mono", Consolas, monospace';

export const THEMES: PipTheme[] = [
  {
    id: 'minimal',
    name: 'Minimal',
    settings: {
      backgroundColor: '#0c0c10',
      textColor: '#ffffff',
      accentColor: '#ff2e5b',
      fontFamily: SANS,
      fontWeight: 600,
      frameStyle: 'fin',
      textGlow: false,
      dimOpacity: 0.32,
      cornerRadius: 14,
      opacity: 0.92,
    },
  },
  {
    id: 'neon',
    name: 'Néon',
    settings: {
      backgroundColor: '#060214',
      textColor: '#ece8ff',
      accentColor: '#00f0ff',
      fontFamily: SANS,
      fontWeight: 700,
      frameStyle: 'lueur-pulse',
      textGlow: true,
      dimOpacity: 0.24,
      cornerRadius: 12,
      opacity: 0.95,
    },
  },
  {
    id: 'sakura',
    name: 'Sakura',
    settings: {
      // Nuit de cerisiers en fleurs : contraste net, teinte rosée douce et pétales multicouches.
      backgroundColor: '#1c0d18',
      textColor: '#fff0f6',
      accentColor: '#ff7eb6',
      fontFamily: SERIF,
      fontWeight: 600,
      frameStyle: 'petales',
      textGlow: true,
      dimOpacity: 0.28,
      cornerRadius: 20,
      opacity: 0.94,
    },
  },
  {
    id: 'hiver',
    name: 'Hiver',
    settings: {
      backgroundColor: '#071324',
      textColor: '#f0f8ff',
      accentColor: '#7dd3fc',
      fontFamily: SANS,
      fontWeight: 600,
      frameStyle: 'neige',
      textGlow: true,
      dimOpacity: 0.28,
      cornerRadius: 18,
      opacity: 0.93,
    },
  },
  {
    id: 'cyberpunk',
    name: 'Cyberpunk',
    settings: {
      backgroundColor: '#0d0221',
      textColor: '#f6e9ff',
      accentColor: '#ff2a6d',
      fontFamily: SANS,
      fontWeight: 700,
      frameStyle: 'coins',
      textGlow: true,
      dimOpacity: 0.26,
      cornerRadius: 4,
      opacity: 0.95,
    },
  },
  {
    id: 'retro',
    name: 'Rétro CRT',
    settings: {
      backgroundColor: '#061108',
      textColor: '#9dff9d',
      accentColor: '#ffd94a',
      fontFamily: MONO,
      fontWeight: 500,
      frameStyle: 'scanlines',
      textGlow: true,
      dimOpacity: 0.28,
      cornerRadius: 10,
      opacity: 0.96,
    },
  },
  {
    id: 'minuit',
    name: 'Minuit',
    settings: {
      backgroundColor: '#081122',
      textColor: '#e2edff',
      accentColor: '#60a5fa',
      fontFamily: SANS,
      fontWeight: 600,
      frameStyle: 'etoiles',
      textGlow: true,
      dimOpacity: 0.28,
      cornerRadius: 16,
      opacity: 0.92,
    },
  },
  {
    id: 'vinyle',
    name: 'Vinyle',
    settings: {
      backgroundColor: '#1b1410',
      textColor: '#f7e8d4',
      accentColor: '#e0a152',
      fontFamily: SERIF,
      fontWeight: 600,
      frameStyle: 'double',
      textGlow: false,
      dimOpacity: 0.3,
      cornerRadius: 10,
      opacity: 0.95,
    },
  },
  {
    id: 'papier',
    name: 'Papier',
    settings: {
      backgroundColor: '#faf5eb',
      textColor: '#292520',
      accentColor: '#c2410c',
      fontFamily: SERIF,
      fontWeight: 600,
      frameStyle: 'ruban',
      textGlow: false,
      dimOpacity: 0.36,
      cornerRadius: 6,
      opacity: 0.97,
    },
  },
  {
    id: 'aurore',
    name: 'Aurore',
    settings: {
      backgroundColor: '#06121b',
      textColor: '#e6fff9',
      accentColor: '#34d399',
      fontFamily: SANS,
      fontWeight: 600,
      frameStyle: 'aurore',
      textGlow: true,
      dimOpacity: 0.26,
      cornerRadius: 16,
      opacity: 0.93,
    },
  },
  {
    id: 'givre',
    name: 'Verre givré',
    settings: {
      backgroundColor: '#0f172a',
      textColor: '#f8fafc',
      accentColor: '#93c5fd',
      fontFamily: SANS,
      fontWeight: 600,
      frameStyle: 'givre',
      textGlow: false,
      dimOpacity: 0.32,
      cornerRadius: 16,
      opacity: 0.82,
    },
  },
  {
    id: 'soleil',
    name: 'Crépuscule',
    settings: {
      backgroundColor: '#1b0b1f',
      textColor: '#fff1e6',
      accentColor: '#fb923c',
      fontFamily: SANS,
      fontWeight: 600,
      frameStyle: 'degrade',
      textGlow: true,
      dimOpacity: 0.28,
      cornerRadius: 16,
      opacity: 0.94,
    },
  },
  {
    id: 'foret',
    name: 'Forêt',
    settings: {
      backgroundColor: '#091510',
      textColor: '#e6f4ea',
      accentColor: '#4ade80',
      fontFamily: SERIF,
      fontWeight: 600,
      frameStyle: 'vignette',
      textGlow: false,
      dimOpacity: 0.3,
      cornerRadius: 12,
      opacity: 0.94,
    },
  },
];

export interface FrameOption {
  id: PipSettings['frameStyle'];
  name: string;
  animated: boolean;
  /** Indication de coût affichée dans les réglages. */
  cost: string;
}

export const FRAME_STYLES: FrameOption[] = [
  // Statiques : peints une fois, coût nul ensuite.
  { id: 'aucun', name: 'Aucun', animated: false, cost: 'nul' },
  { id: 'fin', name: 'Liseré fin', animated: false, cost: 'nul' },
  { id: 'lueur', name: 'Lueur néon', animated: false, cost: 'nul' },
  { id: 'double', name: 'Double filet', animated: false, cost: 'nul' },
  { id: 'coins', name: 'Équerres', animated: false, cost: 'nul' },
  { id: 'ruban', name: 'Ruban', animated: false, cost: 'nul' },
  { id: 'scanlines', name: 'Scanlines', animated: false, cost: 'nul' },
  { id: 'givre', name: 'Givre', animated: false, cost: 'nul' },
  { id: 'degrade', name: 'Bordure dégradée', animated: false, cost: 'nul' },
  { id: 'vignette', name: 'Cinéma', animated: false, cost: 'nul' },

  // Animés : tournent en continu tant que la fenêtre est visible.
  { id: 'lueur-pulse', name: 'Lueur pulsée', animated: true, cost: 'très léger' },
  { id: 'scanlines-anim', name: 'Scanlines défilantes', animated: true, cost: 'très léger' },
  { id: 'etoiles', name: 'Nuit étoilée', animated: true, cost: 'très léger' },
  { id: 'aurore', name: 'Aurore boréale', animated: true, cost: 'très léger' },
  { id: 'petales', name: 'Pétales', animated: true, cost: 'léger' },
  { id: 'neige', name: 'Neige d’hiver', animated: true, cost: 'léger' },
  { id: 'balayage', name: 'Balayage rotatif', animated: true, cost: 'modéré' },
];
