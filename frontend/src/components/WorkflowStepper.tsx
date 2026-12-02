import React from 'react';
import {
  UploadCloud,
  SlidersHorizontal,
  Sparkles,
  FileSpreadsheet,
  ArrowRight,
  Check,
} from 'lucide-react';

interface WorkflowStepperProps {
  hasFile: boolean;
  isConfigured: boolean;
  isGenerating: boolean;
  hasResult: boolean;
  onStepClick?: (step: 1 | 2 | 3 | 4) => void;
}

export const WorkflowStepper: React.FC<WorkflowStepperProps> = ({
  hasFile,
  isConfigured,
  isGenerating,
  hasResult,
  onStepClick,
}) => {
  const steps: Array<{
    num: 1 | 2 | 3 | 4;
    title: string;
    subtitle: string;
    icon: React.ReactNode;
    done: boolean;
    active: boolean;
  }> = [
    {
      num: 1,
      title: 'Upload Requirements',
      subtitle: 'PDF, DOCX, TXT, CSV, XLSX',
      icon: <UploadCloud className="w-4 h-4" />,
      done: hasFile || hasResult,
      active: !hasFile && !hasResult,
    },
    {
      num: 2,
      title: 'Configure Settings',
      subtitle: 'Export & Traceability options',
      icon: <SlidersHorizontal className="w-4 h-4" />,
      done: (hasFile && isConfigured) || hasResult,
      active: hasFile && !isGenerating && !hasResult,
    },
    {
      num: 3,
      title: 'Generate Test Cases',
      subtitle: 'FAISS retrieval & RAG suite',
      icon: <Sparkles className={`w-4 h-4 ${isGenerating ? 'animate-spin' : ''}`} />,
      done: hasResult,
      active: isGenerating,
    },
    {
      num: 4,
      title: 'Review & Export',
      subtitle: 'RTM & 5-sheet Excel',
      icon: <FileSpreadsheet className="w-4 h-4" />,
      done: hasResult,
      active: hasResult,
    },
  ];

  return (
    <section
      aria-label="Test Generation Workflow"
      className="saas-card px-4 py-4 sm:px-6 sm:py-5"
    >
      <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
        {steps.map((step, idx) => (
          <React.Fragment key={step.num}>
            <button
              type="button"
              onClick={() => onStepClick && onStepClick(step.num)}
              className={`flex-1 flex items-center gap-3 p-3 rounded-xl border text-left transition-all ${
                step.active
                  ? 'border-violet-400 bg-violet-50/70 shadow-sm'
                  : step.done
                    ? 'border-emerald-200 bg-emerald-50/50 hover:border-emerald-300'
                    : 'border-slate-200 bg-slate-50/60 hover:border-slate-300'
              }`}
            >
              <div
                className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 font-bold text-xs transition-colors ${
                  step.active
                    ? 'bg-gradient-to-br from-indigo-600 to-violet-600 text-white shadow-sm shadow-violet-500/30'
                    : step.done
                      ? 'bg-emerald-600 text-white'
                      : 'bg-[#0f172a] text-white'
                }`}
              >
                {step.done && !step.active ? <Check className="w-4 h-4" /> : step.icon}
              </div>

              <div className="min-w-0">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Step {step.num}
                </div>
                <div className="text-xs sm:text-sm font-bold text-slate-900 truncate">
                  {step.title}
                </div>
                <div className="text-[11px] text-slate-500 truncate">{step.subtitle}</div>
              </div>
            </button>

            {idx < steps.length - 1 && (
              <div className="hidden md:flex items-center justify-center text-slate-300 shrink-0">
                <ArrowRight className="w-4 h-4" />
              </div>
            )}
          </React.Fragment>
        ))}
      </div>
    </section>
  );
};
