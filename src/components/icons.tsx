// Icons drawn to match the canvas designs: fine strokes, round caps, neutral greys.
import Svg, { Circle, G, Path, Rect } from 'react-native-svg';
import { color } from '@/lib/theme';

export function BackIcon() {
  return (
    <Svg width={20} height={20} viewBox="0 0 20 20">
      <Path d="M12.5 4l-6 6 6 6" fill="none" stroke={color.ink} strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

export function PlusIcon({ tint = color.paper, size = 14 }: { tint?: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 16 16">
      <Path d="M8 3v10M3 8h10" stroke={tint} strokeWidth={1.8} strokeLinecap="round" />
    </Svg>
  );
}

export function BellIcon() {
  return (
    <Svg width={18} height={18} viewBox="0 0 18 18">
      <Path d="M4.5 12.5V8a4.5 4.5 0 0 1 9 0v4.5l1.2 1.5H3.3l1.2-1.5zM7.3 15.5a1.8 1.8 0 0 0 3.4 0" fill="none" stroke={color.ink} strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" />
    </Svg>
  );
}

export function CheckIcon({ tint = '#FFFFFF', size = 14, width = 2 }: { tint?: string; size?: number; width?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 14 14">
      <Path d="M3 7.4l2.6 2.6L11 4.4" fill="none" stroke={tint} strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

export function MissIcon({ size = 14, tint = color.grey }: { size?: number; tint?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 14 14">
      <Path d="M3.6 3.6l6.8 6.8M10.4 3.6l-6.8 6.8" fill="none" stroke={tint} strokeWidth={1.5} strokeLinecap="round" />
    </Svg>
  );
}

export function MovedIcon() {
  return (
    <Svg width={20} height={20} viewBox="0 0 14 14" style={{ marginTop: -4 }}>
      <Path d="M3.5 4.2L6.3 7 3.5 9.8M7.7 4.2L10.5 7 7.7 9.8" fill="none" stroke={color.grey} strokeWidth={1.15} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

export function RepeatIcon() {
  return (
    <Svg width={14} height={14} viewBox="0 0 14 14">
      <G transform="rotate(25 7 7.5)">
        <Path d="M10.69 4.92A4.5 4.5 0 1 1 7 3" fill="none" stroke={color.soft} strokeWidth={1.15} strokeLinecap="round" />
        <Path d="M6.6 1.2L8.4 3 6.6 4.8" fill="none" stroke={color.soft} strokeWidth={1.15} strokeLinecap="round" strokeLinejoin="round" />
      </G>
    </Svg>
  );
}

// Send, in the round button beside a message box.
export function SendIcon({ tint = color.paper }: { tint?: string }) {
  return (
    <Svg width={14} height={14} viewBox="0 0 16 16">
      <Path d="M8 13.2V3M3.6 7.2L8 2.8l4.4 4.4" fill="none" stroke={tint} strokeWidth={2.1} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

// A photo: a frame with a sun and hills.
export function PhotoIcon({ tint = color.grey }: { tint?: string }) {
  return (
    <Svg width={20} height={20} viewBox="0 0 20 20">
      <Rect x={2.75} y={3.75} width={14.5} height={12.5} rx={3} fill="none" stroke={tint} strokeWidth={1.5} />
      <Circle cx={7.3} cy={8.1} r={1.4} fill={tint} />
      <Path d="M3.4 14.6l3.9-3.9 2.9 2.9 2.4-2.4 4.2 4.2" fill="none" stroke={tint} strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

export function ChevronIcon() {
  return (
    <Svg width={7} height={12} viewBox="0 0 7 12">
      <Path d="M1.2 1.2L5.8 6l-4.6 4.8" fill="none" stroke="#B4AFA7" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

export function ArrowIcon() {
  return (
    <Svg width={15} height={10} viewBox="0 0 15 10">
      <Path d="M1 5H13.4M9.6 1.4L13.4 5 9.6 8.6" fill="none" stroke={color.soft} strokeWidth={1.4} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

export function InfoIcon() {
  return (
    <Svg width={16} height={16} viewBox="0 0 18 18">
      <Circle cx={9} cy={9} r={8.3} fill="none" stroke={color.soft} strokeWidth={1.1} />
      <Circle cx={9.1} cy={5.3} r={1.05} fill={color.soft} />
      <Path d="M7.5 7.9h2.35v4.75h1.05v1.05H7.25v-1.05h1.15V8.95h-0.9z" fill={color.soft} />
    </Svg>
  );
}

// The info icon's sibling for errors: a filled danger-coloured circle with a white exclamation mark.
export function AlertIcon() {
  return (
    <Svg width={16} height={16} viewBox="0 0 18 18">
      <Circle cx={9} cy={9} r={9} fill={color.danger} />
      <Path d="M9 4.8v5.4" stroke={color.card} strokeWidth={1.9} strokeLinecap="round" />
      <Circle cx={9} cy={13.1} r={1.1} fill={color.card} />
    </Svg>
  );
}

export function ShareIcon() {
  return (
    <Svg width={16} height={18} viewBox="0 0 16 18">
      <Path d="M8 11V2M4.8 5L8 1.8 11.2 5M3 8.5V15.5H13V8.5" fill="none" stroke={color.paper} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

// Dock icons. Active versions are filled ink, idle ones are grey outlines.
export function HomeTabIcon({ active }: { active: boolean }) {
  return active ? (
    <Svg width={22} height={22} viewBox="0 0 22 22">
      <Circle cx={11} cy={11} r={8.5} fill={color.tab} />
      <Path d="M7.6 11.2l2.3 2.3 4.6-5" fill="none" stroke={color.paper} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  ) : (
    <Svg width={22} height={22} viewBox="0 0 22 22">
      <Circle cx={11} cy={11} r={8.25} fill="none" stroke={color.muted} strokeWidth={1.6} />
      <Path d="M7.6 11.2l2.3 2.3 4.6-5" fill="none" stroke={color.muted} strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

export function PeopleTabIcon({ active }: { active: boolean }) {
  return active ? (
    <Svg width={22} height={22} viewBox="0 0 22 22">
      <Circle cx={15.2} cy={7.4} r={2.8} fill={color.tab} fillOpacity={0.45} />
      <Path d="M15 13.1c2.7 0 4.6 1.8 5.2 4.6.1.5-.3.9-.8.9h-3.2c-.4-2.3-1.4-4.1-2.9-5.3.5-.1 1.1-.2 1.7-.2z" fill={color.tab} fillOpacity={0.45} />
      <Circle cx={9} cy={7.6} r={3.4} fill={color.tab} />
      <Path d="M2.7 18.6c.8-3.4 3.3-5.3 6.3-5.3s5.5 1.9 6.3 5.3c.1.5-.3.9-.8.9H3.5c-.5 0-.9-.4-.8-.9z" fill={color.tab} />
    </Svg>
  ) : (
    <Svg width={22} height={22} viewBox="0 0 22 22">
      <Circle cx={9} cy={7.6} r={3.2} fill="none" stroke={color.muted} strokeWidth={1.6} />
      <Path d="M3 18.6c.8-3.2 3.2-5 6-5s5.2 1.8 6 5" fill="none" stroke={color.muted} strokeWidth={1.6} strokeLinecap="round" />
      <Circle cx={15.6} cy={8} r={2.4} fill="none" stroke={color.muted} strokeWidth={1.6} />
      <Path d="M16.6 13.2c1.9.5 3.2 2.2 3.7 4.6" fill="none" stroke={color.muted} strokeWidth={1.6} strokeLinecap="round" />
    </Svg>
  );
}

export function LedgerTabIcon({ active }: { active: boolean }) {
  return active ? (
    <Svg width={22} height={22} viewBox="0 0 22 22">
      <Rect x={4.5} y={3} width={13} height={16} rx={2.6} fill={color.tab} />
      <Path d="M8.4 3v16" stroke={color.paper} strokeWidth={1.4} />
      <Path d="M11.2 8h3.6M11.2 11h3.6" stroke={color.paper} strokeWidth={1.4} strokeLinecap="round" />
    </Svg>
  ) : (
    <Svg width={22} height={22} viewBox="0 0 22 22">
      <Rect x={4.75} y={3.25} width={12.5} height={15.5} rx={2.5} fill="none" stroke={color.muted} strokeWidth={1.6} />
      <Path d="M8.4 3.5v15" stroke={color.muted} strokeWidth={1.6} />
      <Path d="M11.2 8h3.4M11.2 11h3.4" stroke={color.muted} strokeWidth={1.6} strokeLinecap="round" />
    </Svg>
  );
}
