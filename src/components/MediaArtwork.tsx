import React, { useState, useEffect } from 'react';
import { BookOpen, Disc3, Film, Headphones, Radio } from 'lucide-react';
import { MediaKind } from '../types/omnigrid';

interface MediaArtworkProps {
  src?: string;
  alt: string;
  kind: MediaKind | 'radio';
  className?: string;
  aspectClass?: string;
  iconSize?: number;
}

const FALLBACK_STYLES: Record<MediaKind | 'radio', { gradient: string; accent: string }> = {
  cinema: {
    gradient: 'from-[#172554]/70 via-[#111622] to-[#0A0D14]',
    accent: 'text-[#2563EB]',
  },
  music: {
    gradient: 'from-[#083344]/70 via-[#111622] to-[#0A0D14]',
    accent: 'text-[#06B6D4]',
  },
  radio: {
    gradient: 'from-[#451A03]/70 via-[#111622] to-[#0A0D14]',
    accent: 'text-[#F59E0B]',
  },
  book: {
    gradient: 'from-[#2E1065]/70 via-[#111622] to-[#0A0D14]',
    accent: 'text-[#8B5CF6]',
  },
  audiobook: {
    gradient: 'from-[#2E1065]/70 via-[#111622] to-[#0A0D14]',
    accent: 'text-[#8B5CF6]',
  },
};

export const MediaArtwork: React.FC<MediaArtworkProps> = ({
  src,
  alt,
  kind,
  className = '',
  aspectClass = 'aspect-square',
  iconSize = 28,
}) => {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  const style = FALLBACK_STYLES[kind];

  const renderIcon = () => {
    switch (kind) {
      case 'cinema':
        return <Film size={iconSize} className={style.accent} />;
      case 'music':
        return <Disc3 size={iconSize} className={style.accent} />;
      case 'radio':
        return <Radio size={iconSize} className={style.accent} />;
      case 'audiobook':
        return <Headphones size={iconSize} className={style.accent} />;
      case 'book':
      default:
        return <BookOpen size={iconSize} className={style.accent} />;
    }
  };

  return (
    <div
      className={`relative overflow-hidden bg-[#111622] ${aspectClass} ${className}`}
    >
      {src && !failed ? (
        <img
          src={src}
          alt={alt}
          referrerPolicy="no-referrer"
          loading="lazy"
          onError={() => setFailed(true)}
          className="h-full w-full object-cover transition-transform duration-300"
        />
      ) : (
        <div
          className={`flex h-full w-full flex-col items-center justify-center bg-gradient-to-br ${style.gradient} p-3`}
        >
          <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-[#1E293B] bg-[#0A0D14]/70">
            {renderIcon()}
          </div>
        </div>
      )}
    </div>
  );
};
