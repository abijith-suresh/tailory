import { storePath } from "@solidjs/signals";
import type { ResumeAward } from "@tailory/core";
import type { Component } from "solid-js";

import FormField from "@/components/ui/FormField";
import Input from "@/components/ui/Input";
import { ReorderableList } from "@/components/ui/ReorderableList";
import Textarea from "@/components/ui/Textarea";
import { resume, setResume } from "@/store/resume";

function newAward(): ResumeAward {
  return {
    id: crypto.randomUUID(),
    title: "",
    awarder: "",
    date: "",
    summary: "",
  };
}

const AwardsForm: Component = () => {
  const addEntry = () => {
    setResume(storePath("awards", (a) => [...(a ?? []), newAward()]));
  };

  const removeEntry = (id: string) => {
    setResume(storePath("awards", (a) => (a ?? []).filter((e) => e.id !== id)));
  };

  const reorder = (items: ResumeAward[]) => {
    setResume(storePath("awards", items));
  };

  const updateField = <K extends keyof ResumeAward>(
    id: string,
    field: K,
    value: ResumeAward[K]
  ) => {
    setResume(storePath("awards", (a) => a?.id === id, field, value));
  };

  return (
    <ReorderableList
      items={resume.awards ?? []}
      onReorder={reorder}
      onRemove={removeEntry}
      onAdd={addEntry}
      addLabel="Add award"
      renderItem={(item) => (
        <div class="space-y-3 pr-12">
          <FormField label="Award Title" id={`award-title-${item.id}`}>
            <Input
              id={`award-title-${item.id}`}
              value={item.title}
              onInput={(v) => updateField(item.id, "title", v)}
              placeholder="Engineering Excellence Award"
            />
          </FormField>

          <div class="grid grid-cols-2 gap-3">
            <FormField label="Awarded By" id={`award-awarder-${item.id}`}>
              <Input
                id={`award-awarder-${item.id}`}
                value={item.awarder ?? ""}
                onInput={(v) => updateField(item.id, "awarder", v)}
                placeholder="Acme Corp"
              />
            </FormField>
            <FormField label="Date" id={`award-date-${item.id}`}>
              <Input
                id={`award-date-${item.id}`}
                value={item.date ?? ""}
                onInput={(v) => updateField(item.id, "date", v)}
                placeholder="2023"
              />
            </FormField>
          </div>

          <FormField label="Summary" id={`award-summary-${item.id}`}>
            <Textarea
              id={`award-summary-${item.id}`}
              value={item.summary ?? ""}
              onInput={(v) => updateField(item.id, "summary", v)}
              placeholder="What the award recognized…"
              rows={2}
            />
          </FormField>
        </div>
      )}
    />
  );
};

export default AwardsForm;
