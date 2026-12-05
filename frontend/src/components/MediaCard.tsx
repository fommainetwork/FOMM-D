import React from "react";
import {
  FileText,
  Film,
  Globe,
  Image as ImageIcon,
  Lock,
  Music,
  Play,
  MoreVertical,
} from "lucide-react";
import type { MediaFile } from "../types/api";
import { withAuthQuery } from "../api/client";
import { formatBytes, formatDuration, tagColorClass } from "../utils/format";

interface Props {
  item: MediaFile;
  selected: boolean;
  onSelect: (item: MediaFile) => void;
}

export const MediaCard: React.FC<Props> = ({ item, selected, onSelect }) => {
  const thumbSrc = item.thumbnail_url
    ? withAuthQuery(item.thumbnail_url)
    : item.media_kind === "image"
    ? withAuthQuery(item.stream_url)
    : null;

  const extLabel = item.extension.replace(".", "").toUpperCase();
  const dimLabel =
    item.width && item.height
      ? `${item.width}×${item.height}`
      : item.duration_seconds
      ? formatDuration(item.duration_seconds)
      : null;

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => onSelect(item)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect(item);
        }
      }}
      className={`group rounded-2xl bg-white border transition-all cursor-pointer overflow-hidden focus:outline-none focus:ring-2 focus:ring-blue-500/40 ${
        selected
          ? "border-blue-500 ring-2 ring-blue-500/20 shadow-md"
          : "border-slate-200/80 hover:border-slate-300 hover:shadow-sm"
      }`}
    >
      {/* Thumbnail Preview */}
      <div className="relative aspect-[16/10] bg-slate-100 overflow-hidden flex items-center justify-center">
        {thumbSrc ? (
          <img
            src={thumbSrc}
            alt={item.filename}
            loading="lazy"
            className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-300"
          />
        ) : (
          <div className="flex flex-col items-center justify-center text-slate-400">
            {item.media_kind === "video" ? (
              <Film className="w-9 h-9" />
            ) : item.media_kind === "audio" ? (
              <Music className="w-9 h-9" />
            ) : (
              <FileText className="w-9 h-9" />
            )}
            <span className="text-[11px] font-medium mt-1.5 uppercase tracking-wide">{extLabel}</span>
          </div>
        )}

        {/* Top-left privacy indicator */}
        <div className="absolute top-2.5 left-2.5">
          {item.is_public ? (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-600/90 text-white text-[10px] font-medium backdrop-blur-sm">
              <Globe className="w-2.5 h-2.5" /> Public
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-900/60 text-white text-[10px] font-medium backdrop-blur-sm opacity-0 group-hover:opacity-100 transition-opacity">
              <Lock className="w-2.5 h-2.5" /> Private
            </span>
          )}
        </div>

        {/* Bottom-left media kind icon / video play pill */}
        <div className="absolute bottom-2.5 left-2.5 flex items-center gap-1.5">
          {item.media_kind === "video" ? (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-900/75 text-white text-[11px] font-medium backdrop-blur-sm">
              <Play className="w-2.5 h-2.5 fill-current" />
              {item.duration_seconds ? formatDuration(item.duration_seconds) : "Video"}
            </span>
          ) : (
            <span className="inline-flex items-center justify-center w-6 h-6 rounded-md bg-slate-900/60 text-white backdrop-blur-sm">
              {item.media_kind === "image" ? (
                <ImageIcon className="w-3.5 h-3.5" />
              ) : item.media_kind === "audio" ? (
                <Music className="w-3.5 h-3.5" />
              ) : (
                <FileText className="w-3.5 h-3.5" />
              )}
            </span>
          )}
        </div>

        {/* Bottom-right duration badge for video */}
        {item.media_kind === "video" && item.duration_seconds && (
          <span className="absolute bottom-2.5 right-2.5 px-1.5 py-0.5 rounded bg-slate-900/75 text-white text-[10px] font-mono">
            {formatDuration(item.duration_seconds)}
          </span>
        )}
      </div>

      {/* Card Body */}
      <div className="p-3">
        <div className="flex items-start justify-between gap-2">
          <h3 className="text-[13px] font-semibold text-slate-800 truncate" title={item.filename}>
            {item.filename}
          </h3>
          <MoreVertical className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
        </div>

        <p className="text-[11px] text-slate-500 mt-0.5 truncate">
          {formatBytes(item.size_bytes)} &middot; {extLabel}
          {dimLabel ? ` · ${dimLabel}` : ""}
        </p>

        <div className="mt-2 flex flex-wrap gap-1 min-h-[20px]">
          {item.tags.slice(0, 3).map((tag) => (
            <span
              key={tag}
              className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-medium border ${tagColorClass(
                tag
              )}`}
            >
              {tag}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
};
