import { useState } from 'react';
import { ArrowUpLeft, Bot } from 'lucide-react';
import type { Project } from '../types';
import { formatPriceLabel } from '../utils/validation';

interface ProjectCardProps {
  project: Project;
  onOpenProject: (id: number) => void;
}

export function ProjectCard({ project, onOpenProject }: ProjectCardProps) {
  const [imgFailed, setImgFailed] = useState(false);

  return (
    <article className="group flex flex-col overflow-hidden rounded-xl border border-[#22252E] bg-[#111318] transition-colors duration-200 hover:border-[#3A3E4D]">
      <div className="relative aspect-[4/3] w-full overflow-hidden bg-[#151821]">
        {project.cover_image && !imgFailed ? (
          <img
            src={project.cover_image}
            alt={project.title}
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
          />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-gradient-to-br from-[#161922] to-[#0D0F14] p-6 text-center">
            <Bot className="h-8 w-8 text-[#D4AF37]" />
            <span className="text-xs text-[#9CA3AF]">{project.bot_name}</span>
          </div>
        )}
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#090A0D]/80 via-transparent to-transparent" />
      </div>

      <div className="flex flex-1 flex-col justify-between p-5 space-y-4">
        <div className="space-y-2">
          <div className="flex items-center gap-2 text-xs text-[#9CA3AF]">
            <span>{project.category}</span>
            <span aria-hidden="true">·</span>
            <span>{project.bot_name}</span>
            <span aria-hidden="true">·</span>
            <span className="font-semibold text-[#D4AF37] tabular-nums">
              {formatPriceLabel(project.is_paid, project.price, project.currency)}
            </span>
          </div>

          <h3 className="font-display text-lg font-bold text-[#F4F4F5] leading-snug">
            {project.title}
          </h3>

          <p className="line-clamp-2 text-sm leading-relaxed text-[#A1A1AA]">
            {project.description}
          </p>
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-[#1D2029] pt-4">
          <button
            type="button"
            onClick={() => onOpenProject(project.id)}
            aria-label={`مشاهدة تفاصيل ${project.title}`}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-[#D4AF37] whitespace-nowrap shrink-0 transition-colors hover:text-[#E5C158]"
          >
            <span>مشاهدة التفاصيل</span>
            <ArrowUpLeft className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={() => onOpenProject(project.id)}
            aria-label={`${project.is_paid ? (project.has_access ? 'فتح المشروع' : 'الحصول على المشروع') : 'تنزيل مجاني'} ${project.title}`}
            className="rounded-lg border border-[#2B2F3C] bg-[#171A22] px-3.5 py-2 text-xs font-semibold text-[#F4F4F5] whitespace-nowrap shrink-0 transition-colors hover:border-[#D4AF37] hover:text-[#D4AF37]"
          >
            {project.is_paid
              ? project.has_access
                ? 'فتح المشروع'
                : 'الحصول على المشروع'
              : 'تنزيل مجاني'}
          </button>
        </div>
      </div>
    </article>
  );
}
