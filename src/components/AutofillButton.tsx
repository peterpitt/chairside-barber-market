import { useState } from "react";
import { toast } from "sonner";
import { Loader2, Sparkles } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { errMessage } from "@/lib/errors";
import type { Tables } from "@/integrations/supabase/types";

type Photo = Tables<"barber_photos">;
type Draft = {
  intro: string;
  photo_captions: { photo_id: string; caption: string; refs: { id: string; name: string }[] }[];
  refs: { id: string; name: string; similarity: number }[];
};

const ERRORS: Record<number, string> = {
  400: "請先勾選要讓 AI 撰寫的照片",
  401: "請重新登入",
  403: "這不是你的理髮師",
};

// Asks the server for a draft, lets the shop edit it, and saves only on 「套用」,
// using the shop's own session and the existing RLS policies.
export function AutofillButton({
  barberId,
  photos,
  selectedIds,
  photoUrl,
  onApplied,
}: {
  barberId: string;
  photos: Photo[];
  selectedIds: string[];
  photoUrl: (path: string) => string;
  onApplied: (intro: string) => Promise<void>;
}) {
  const [writing, setWriting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);

  async function generate() {
    setWriting(true);
    try {
      const { data } = await supabase.auth.getSession();
      const res = await fetch("/api/ai/autofill", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${data.session?.access_token ?? ""}`,
        },
        body: JSON.stringify({ barber_id: barberId, photo_ids: selectedIds }),
      });
      if (!res.ok) throw new Error(ERRORS[res.status] ?? "AI 服務暫時無法使用，請稍後再試");
      setDraft((await res.json()) as Draft);
    } catch (err) {
      toast.error("AI 自動填寫失敗", { description: errMessage(err) });
    } finally {
      setWriting(false);
    }
  }

  async function apply() {
    if (!draft) return;
    setSaving(true);
    const intro = draft.intro.trim();
    const results = await Promise.all([
      supabase
        .from("barbers")
        .update({ intro: intro || null })
        .eq("id", barberId),
      ...draft.photo_captions
        .filter((c) => c.caption.trim())
        .map((c) =>
          supabase.from("barber_photos").update({ caption: c.caption.trim() }).eq("id", c.photo_id),
        ),
    ]);
    setSaving(false);
    const failed = results.find((r) => r.error);
    if (failed) {
      // Keep the dialog open so the draft is not lost; saving again is safe.
      toast.error("部分內容儲存失敗，請再按一次套用", { description: errMessage(failed.error) });
      return;
    }
    setDraft(null);
    toast.success("已套用");
    await onApplied(intro);
  }

  const hint =
    photos.length === 0
      ? "先上傳作品照，AI 才能幫你寫"
      : selectedIds.length === 0
        ? "勾選照片的 AI，再按「AI 自動填寫」"
        : `AI 會為勾選的 ${selectedIds.length} 張照片撰寫說明`;

  return (
    <div className="mt-3 flex flex-wrap items-center gap-3">
      <Button
        variant="pillOutline"
        size="sm"
        className="px-4"
        onClick={generate}
        disabled={writing || selectedIds.length === 0}
      >
        {writing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
        {writing ? "AI 撰寫中…" : "AI 自動填寫"}
      </Button>
      <span className="text-xs text-muted-foreground">{hint}</span>

      <Dialog open={draft !== null} onOpenChange={(open) => !open && !saving && setDraft(null)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle className="font-serif text-2xl">AI 草稿</DialogTitle>
            <DialogDescription>可以直接修改。按「套用」才會儲存。</DialogDescription>
          </DialogHeader>
          {draft && (
            <div className="space-y-5">
              <div className="space-y-1.5">
                <Label htmlFor={`intro-${barberId}`}>自我介紹</Label>
                <Textarea
                  id={`intro-${barberId}`}
                  rows={5}
                  value={draft.intro}
                  onChange={(e) => setDraft({ ...draft, intro: e.target.value })}
                />
              </div>
              <div className="space-y-3">
                <p className="text-sm font-medium">作品照說明</p>
                {draft.photo_captions.map((c, i) => {
                  const photo = photos.find((p) => p.id === c.photo_id);
                  return (
                    <div key={c.photo_id} className="flex gap-3">
                      {photo && (
                        <img
                          src={photoUrl(photo.storage_path)}
                          alt=""
                          className="h-16 w-16 shrink-0 rounded-lg object-cover"
                        />
                      )}
                      <div className="min-w-0 flex-1 space-y-1">
                        <Input
                          aria-label={`第 ${i + 1} 張照片的說明`}
                          value={c.caption}
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              photo_captions: draft.photo_captions.map((x) =>
                                x.photo_id === c.photo_id ? { ...x, caption: e.target.value } : x,
                              ),
                            })
                          }
                        />
                        {c.refs.length > 0 && (
                          <p className="text-xs text-muted-foreground">
                            參考：{c.refs.map((r) => r.name).join("、")}
                          </p>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
              {draft.refs.length > 0 && (
                <p className="text-xs text-muted-foreground">
                  AI 參考了這些髮型範本：{draft.refs.map((r) => r.name).join("、")}
                </p>
              )}
            </div>
          )}
          <DialogFooter>
            <Button
              variant="outline"
              className="rounded-full"
              onClick={() => setDraft(null)}
              disabled={saving}
            >
              取消
            </Button>
            <Button variant="pill" className="px-6" onClick={apply} disabled={saving}>
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              套用
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
