import Svg, { Circle, Ellipse, G, Path, Rect } from 'react-native-svg';

// The welcome illustration: three neutral silhouettes around the shared ledger.
export function WelcomeArt({ width = 300 }: { width?: number }) {
  const height = (width * 212) / 300;
  const scribble = { fill: 'none', stroke: '#111111', strokeWidth: 1.7, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, strokeOpacity: 0.6 };
  const bubble = { fill: '#FFFFFF', stroke: '#111111', strokeOpacity: 0.1, strokeWidth: 1 };
  return (
    <Svg width={width} height={height} viewBox="0 0 340 240" accessibilityLabel="Three people around a shared ledger">
      {/* Person at the top */}
      <G transform="translate(0 -14)">
        <Circle cx={170} cy={27} r={7.5} fill="#B4B3B0" />
        <Path d="M134 134 C134 104 142 86 161 81 C164 76 164 70 164 62 L176 62 C176 70 176 76 179 81 C198 86 206 104 206 134 Z" fill="#B4B3B0" />
        <Ellipse cx={170} cy={48} rx={14.5} ry={17} fill="#B4B3B0" />
      </G>
      {/* The ledger */}
      <G transform="rotate(-2 170 152)">
        <Rect x={120} y={90} width={100} height={126} rx={14} fill="none" stroke="#FAF8F4" strokeWidth={9} />
        <Rect x={120} y={90} width={100} height={126} rx={14} fill="#FFFFFF" stroke="#111111" strokeWidth={1.8} />
        <Rect x={133} y={112} width={12} height={12} rx={3.5} fill="#111111" />
        <Path d="M136 118l2.6 2.6 4.4-5.2" fill="none" stroke="#FFFFFF" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" />
        <Path d="M153 119 C156 113 158 123 161 117 C164 112 166 123 169 118 C172 113 174 122 177 117 C180 113 182 122 186 118 C189 115 191 121 196 118" {...scribble} />
        <Rect x={133} y={136} width={12} height={12} rx={3.5} fill="#111111" />
        <Path d="M136 142l2.6 2.6 4.4-5.2" fill="none" stroke="#FFFFFF" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" />
        <Path d="M153 143 C155 137 158 147 161 141 C164 136 167 147 170 142 C173 137 175 146 179 141 C182 137 185 146 188 142 C191 139 194 145 201 142" {...scribble} />
        <Rect x={133} y={160} width={12} height={12} rx={3.5} fill="#FFFFFF" stroke="#111111" strokeWidth={1.6} />
        <Path d="M153 167 C156 161 158 171 161 165 C164 160 166 171 170 166 C173 161 175 170 178 165 C181 162 184 169 189 166" {...scribble} />
        <Path d="M133 192 C136 186 139 197 142 190 C145 184 147 196 151 190 C154 185 157 195 160 189 C163 185 166 193 170 190" {...scribble} strokeWidth={1.6} strokeOpacity={0.55} />
      </G>
      {/* Person on the left */}
      <G transform="translate(12 14)">
        <Path d="M46 92 C30 92 24 108 30 124 C33 132 30 140 24 146 C36 144 42 132 40 120 C39 110 42 100 50 96 Z" fill="#3A3A3A" />
        <Path d="M22 190 C22 160 30 142 49 137 C52 132 52 126 52 118 L64 118 C64 126 64 132 67 137 C86 142 94 160 94 190 Z" fill="#3A3A3A" />
        <Ellipse cx={58} cy={104} rx={14.5} ry={17} fill="#3A3A3A" />
        <Path d="M74.0 54.0 H84.0 A12.0 12.0 0 0 1 84.0 78.0 H75.0 C71.0 78.0 61.5 79.5 58.0 82.0 C61.5 77.5 64.2 73.9 64.2 72.9 A12.0 12.0 0 0 1 74.0 54.0 Z" {...bubble} />
        <Path d="M74.4 66.6 L77.4 69.5 C79.2 66.5 81.4 64.0 83.9 62.1" fill="none" stroke="#111111" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" />
      </G>
      {/* Person on the right */}
      <G transform="translate(-10 32) rotate(3 284 160)">
        <Path d="M269 70 C266 54 280 50 290 54 C298 57 302 64 299 72 C294 64 284 62 276 66 Z" fill="#777673" />
        <Path d="M248 160 C248 130 256 112 275 107 C278 102 278 96 278 88 L290 88 C290 96 290 102 293 107 C312 112 320 130 320 160 Z" fill="#777673" />
        <Ellipse cx={284} cy={74} rx={14.5} ry={17} fill="#777673" />
      </G>
      {/* Typing bubble above the top person */}
      <G transform="translate(0 -8)">
        <Path d="M202.0 12.0 H222.0 A12.0 12.0 0 0 1 222.0 36.0 H203.0 C199.0 36.0 189.5 37.5 186.0 40.0 C189.5 35.5 192.2 31.9 192.2 30.9 A12.0 12.0 0 0 1 202.0 12.0 Z" {...bubble} />
        <Circle cx={203.5} cy={24} r={2} fill="#57514A" />
        <Circle cx={212} cy={24} r={2} fill="#57514A" />
        <Circle cx={220.5} cy={24} r={2} fill="#57514A" />
      </G>
      {/* Heart bubble by the right person */}
      <G transform="translate(-6 32)">
        <Path d="M300.0 18.0 H310.0 A12.0 12.0 0 0 1 310.0 42.0 H301.0 C297.0 42.0 287.5 43.5 284.0 46.0 C287.5 41.5 290.2 37.9 290.2 36.9 A12.0 12.0 0 0 1 300.0 18.0 Z" {...bubble} />
        <Path d="M305 36 C299.6 32.4 298.2 29.8 299.7 27.4 C301 25.6 303.6 26 305 28.2 C306.4 26 309 25.6 310.3 27.4 C311.8 29.8 310.4 32.4 305 36 Z" fill="#111111" />
      </G>
    </Svg>
  );
}
