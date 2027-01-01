import React from 'react';

interface ShimmerMote {
  id: string;
  top: string;
  left: string;
  size: number;
  kind: 'bead' | 'sparkle';
  color: string;
  duration: string;
  delay: string;
}

const SHIMMER_MOTES: ShimmerMote[] = [
  { id: 'm1', top: '8%', left: '6%', size: 10, kind: 'bead', color: '#C0848A', duration: '4.6s', delay: '0s' },
  { id: 'm2', top: '14%', left: '24%', size: 12, kind: 'sparkle', color: '#D8A3A8', duration: '3.8s', delay: '0.7s' },
  { id: 'm3', top: '10%', left: '54%', size: 8, kind: 'bead', color: '#D9B978', duration: '5.2s', delay: '1.2s' },
  { id: 'm4', top: '18%', left: '88%', size: 14, kind: 'sparkle', color: '#C0848A', duration: '4.1s', delay: '0.4s' },
  { id: 'm5', top: '28%', left: '12%', size: 12, kind: 'sparkle', color: '#C9962E', duration: '4.9s', delay: '1.8s' },
  { id: 'm6', top: '32%', left: '72%', size: 9, kind: 'bead', color: '#9E5E66', duration: '5.4s', delay: '0.9s' },
  { id: 'm7', top: '38%', left: '93%', size: 11, kind: 'bead', color: '#D8A3A8', duration: '4.4s', delay: '2.1s' },
  { id: 'm8', top: '46%', left: '4%', size: 13, kind: 'sparkle', color: '#C0848A', duration: '3.9s', delay: '1.4s' },
  { id: 'm9', top: '54%', left: '45%', size: 8, kind: 'bead', color: '#D9B978', duration: '5.6s', delay: '0.2s' },
  { id: 'm10', top: '62%', left: '84%', size: 13, kind: 'sparkle', color: '#C9962E', duration: '4.3s', delay: '1.6s' },
  { id: 'm11', top: '70%', left: '18%', size: 9, kind: 'bead', color: '#C0848A', duration: '5.0s', delay: '0.8s' },
  { id: 'm12', top: '78%', left: '66%', size: 12, kind: 'sparkle', color: '#D8A3A8', duration: '4.2s', delay: '2.4s' },
  { id: 'm13', top: '86%', left: '9%', size: 10, kind: 'bead', color: '#9E5E66', duration: '4.8s', delay: '1.1s' },
  { id: 'm14', top: '90%', left: '90%', size: 11, kind: 'sparkle', color: '#C0848A', duration: '3.7s', delay: '0.5s' },
];

/**
 * Subtle CSS-animated pearl bead & crystal sparkle shimmer in the storefront background.
 * Uses pointer-events-none and respects prefers-reduced-motion.
 */
export const BeadShimmerBackground: React.FC = () => {
  return (
    <div
      aria-hidden="true"
      className="fixed inset-0 pointer-events-none overflow-hidden z-0"
    >
      {/* Soft ambient rose-gold & pearl glow */}
      <div
        className="absolute -top-24 right-[-10%] w-[460px] h-[460px] rounded-full opacity-30 blur-3xl"
        style={{
          background:
            'radial-gradient(circle, rgba(216,163,168,0.45) 0%, rgba(251,245,244,0) 70%)',
        }}
      />
      <div
        className="absolute top-[45%] -left-24 w-[380px] h-[380px] rounded-full opacity-25 blur-3xl"
        style={{
          background:
            'radial-gradient(circle, rgba(217,185,120,0.38) 0%, rgba(251,245,244,0) 70%)',
        }}
      />

      {SHIMMER_MOTES.map((mote) => {
        const style = {
          top: mote.top,
          left: mote.left,
          '--twinkle-duration': mote.duration,
          '--twinkle-delay': mote.delay,
        } as React.CSSProperties;

        if (mote.kind === 'bead') {
          return (
            <span
              key={mote.id}
              style={{
                ...style,
                width: `${mote.size}px`,
                height: `${mote.size}px`,
                background: `radial-gradient(circle at 32% 30%, #FFFFFF 0%, ${mote.color} 58%, rgba(35,32,36,0.35) 100%)`,
                boxShadow: `0 0 8px ${mote.color}55`,
              }}
              className="absolute rounded-full animate-bead-twinkle"
            />
          );
        }

        return (
          <svg
            key={mote.id}
            viewBox="0 0 24 24"
            width={mote.size}
            height={mote.size}
            style={style}
            className="absolute animate-bead-twinkle"
            fill={mote.color}
          >
            <path d="M12 1L14.6 9.4L23 12L14.6 14.6L12 23L9.4 14.6L1 12L9.4 9.4L12 1Z" />
          </svg>
        );
      })}
    </div>
  );
};
