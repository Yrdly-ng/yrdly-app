"use client";

import { useEffect, useRef, useState } from "react";
import { Camera, Globe, Loader2, Lock } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/hooks/use-supabase-auth";
import { useToast } from "@/hooks/use-toast";
import { GroupAvatar } from "@/components/groups/GroupAvatar";
import {
  GROUP_DESCRIPTION_MAX,
  GROUP_NAME_MAX,
  GroupService,
  validateGroupInput,
  type Group,
  type GroupPrivacy,
} from "@/lib/groups/group-service";
import { cn } from "@/lib/shared/utils";

const PRIVACY_OPTIONS: { value: GroupPrivacy; label: string; hint: string; icon: typeof Globe }[] = [
  { value: "public", label: "Public", hint: "Anyone can join and see posts.", icon: Globe },
  { value: "private", label: "Private", hint: "People ask to join. Only members see posts.", icon: Lock },
];

/** Start a group, or edit one you run. */
export function GroupFormDialog({
  open,
  onOpenChange,
  group,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  group?: Group | null;
  onSaved: (group: Group) => void;
}) {
  const { user } = useAuth();
  const { toast } = useToast();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [privacy, setPrivacy] = useState<GroupPrivacy>("public");
  const [photo, setPhoto] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setName(group?.name ?? "");
    setDescription(group?.description ?? "");
    setPrivacy(group?.privacy ?? "public");
    setPhoto(null);
    setPreview(group?.avatar_url ?? null);
  }, [open, group]);

  useEffect(() => {
    if (!photo) return;
    const url = URL.createObjectURL(photo);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);

  const save = async () => {
    if (!user) return;
    const problem = validateGroupInput({ name, description, privacy });
    if (problem) {
      toast({ variant: "destructive", title: problem });
      return;
    }
    setSaving(true);
    try {
      const avatar_url = photo ? await GroupService.uploadPhoto(user.id, photo) : undefined;
      const input = { name: name.trim(), description: description.trim(), privacy, ...(avatar_url ? { avatar_url } : {}) };
      const saved = group ? await GroupService.update(group.id, input) : await GroupService.create(input);
      onSaved(saved);
      onOpenChange(false);
    } catch (error) {
      toast({
        variant: "destructive",
        title: group ? "Could not save the group" : "Could not start the group",
        description: error instanceof Error ? error.message : "Please try again.",
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !saving && onOpenChange(next)}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{group ? "Edit group" : "Start a group"}</DialogTitle>
          <DialogDescription>
            {group ? "Changes show straight away." : "For your estate, street, church, team or anything your neighbours share."}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="relative rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--yrdly-action)]"
              aria-label={preview ? "Change group photo" : "Add group photo"}
            >
              <GroupAvatar name={name || "Group"} url={preview} size={64} />
              <span className="absolute -bottom-1 -right-1 flex h-6 w-6 items-center justify-center rounded-full bg-foreground text-background">
                <Camera className="h-3.5 w-3.5" aria-hidden />
              </span>
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) setPhoto(file);
                event.target.value = "";
              }}
            />
            <div className="min-w-0 flex-1">
              <label htmlFor="group-name" className="text-sm font-semibold">Name</label>
              <Input
                id="group-name"
                value={name}
                maxLength={GROUP_NAME_MAX}
                onChange={(event) => setName(event.target.value)}
                placeholder="e.g. Ikota Estate Residents"
                className="mt-1"
              />
            </div>
          </div>

          <div>
            <label htmlFor="group-description" className="text-sm font-semibold">What is it about? <span className="font-normal text-[var(--yrdly-label)]">(optional)</span></label>
            <Textarea
              id="group-description"
              value={description}
              maxLength={GROUP_DESCRIPTION_MAX}
              onChange={(event) => setDescription(event.target.value)}
              rows={3}
              placeholder="Who it's for and what you share"
              className="mt-1 resize-none"
            />
          </div>

          <fieldset>
            <legend className="text-sm font-semibold">Who can join?</legend>
            <div className="mt-2 grid gap-2">
              {PRIVACY_OPTIONS.map(({ value, label, hint, icon: Icon }) => (
                <label
                  key={value}
                  className={cn(
                    "flex cursor-pointer items-start gap-3 rounded-2xl border p-3 transition-colors",
                    privacy === value ? "border-[var(--yrdly-action)] bg-[#82DB7E]/10" : "border-[var(--c-border)]",
                  )}
                >
                  <input
                    type="radio"
                    name="group-privacy"
                    value={value}
                    checked={privacy === value}
                    onChange={() => setPrivacy(value)}
                    className="sr-only"
                  />
                  <Icon className="mt-0.5 h-4 w-4 shrink-0 text-[var(--yrdly-action)]" aria-hidden />
                  <span>
                    <span className="block text-sm font-semibold">{label}</span>
                    <span className="block text-xs text-[var(--yrdly-label)]">{hint}</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>

          <Button onClick={save} disabled={saving || !name.trim()} className="h-11 w-full rounded-full font-semibold">
            {saving ? <Loader2 className="h-4 w-4 animate-spin" aria-label="Saving" /> : group ? "Save" : "Start group"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
