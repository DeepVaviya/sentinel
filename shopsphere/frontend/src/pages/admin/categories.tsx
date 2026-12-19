import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import type { Category } from '@shopsphere/shared';
import { api, errorMessage } from '@/lib/api';
import { Button, Card, Input, Textarea, PageHeader, ErrorState } from '@/components/ui';
const blank = { slug: '', name: '', description: '', image: '' };
export default function AdminCategories() {
  const qc = useQueryClient();
  const [original, setOriginal] = useState('');
  const [draft, setDraft] = useState(blank);
  const list = useQuery({
    queryKey: ['admin', 'categories'],
    queryFn: () => api<{ items: Category[] }>('/admin/categories'),
  });
  const reset = () => {
    setOriginal('');
    setDraft(blank);
  };
  const save = useMutation({
    mutationFn: ({ slug, body }: { slug: string; body: object }) =>
      api('/admin/categories' + (slug ? '/' + slug : ''), { method: slug ? 'PATCH' : 'POST', body }),
    onSuccess: async () => {
      reset();
      await qc.invalidateQueries();
      toast.success('Categories updated');
    },
    onError: (err) => toast.error(errorMessage(err)),
  });
  return (
    <div className="space-y-6">
      <PageHeader title="Categories" />
      <Card className="p-5">
        <form
          className="grid gap-4 text-sm sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate({
              slug: original,
              body: { ...draft, image: draft.image ? { url: draft.image, alt: draft.name } : null },
            });
          }}
        >
          <label>
            Name
            <Input
              required
              maxLength={80}
              value={draft.name}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
            />
          </label>
          <label>
            Slug
            <Input
              required
              pattern="[a-z0-9]+(-[a-z0-9]+)*"
              maxLength={60}
              value={draft.slug}
              onChange={(e) => setDraft({ ...draft, slug: e.target.value })}
            />
          </label>
          <label className="sm:col-span-2">
            Image URL · images.unsplash.com
            <Input
              type="url"
              value={draft.image}
              onChange={(e) => setDraft({ ...draft, image: e.target.value })}
            />
          </label>
          <label className="sm:col-span-2">
            Description
            <Textarea
              maxLength={500}
              value={draft.description}
              onChange={(e) => setDraft({ ...draft, description: e.target.value })}
            />
          </label>
          <div className="flex gap-2">
            <Button type="submit" loading={save.isPending}>
              {original ? 'Save changes' : 'Create category'}
            </Button>
            {original && (
              <Button type="button" variant="ghost" onClick={reset}>
                Cancel
              </Button>
            )}
          </div>
        </form>
      </Card>
      <p className="text-sm text-muted">
        Archiving hides the category from navigation and new assignments. Existing products stay available.
        Reassign them before changing the slug.
      </p>
      {list.isError && <ErrorState error={list.error} onRetry={() => void list.refetch()} />}
      <Card className="divide-y divide-line">
        {list.data?.items.map((c) => (
          <div className="flex flex-wrap items-center gap-3 p-4" key={c.slug}>
            <div className="mr-auto">
              <h2 className="font-semibold">
                {c.name}
                {c.archived ? ' · Archived' : ''}
              </h2>
              <p className="text-xs text-muted">
                {c.slug} · {c.productCount} products
              </p>
            </div>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setOriginal(c.slug);
                setDraft({
                  name: c.name,
                  slug: c.slug,
                  description: c.description,
                  image: c.image?.url ?? '',
                });
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
            >
              Edit
            </Button>
            <Button
              size="sm"
              disabled={save.isPending}
              variant="ghost"
              onClick={() => save.mutate({ slug: c.slug, body: { archived: !c.archived } })}
            >
              {c.archived ? 'Restore' : 'Archive'}
            </Button>
          </div>
        ))}
      </Card>
    </div>
  );
}
