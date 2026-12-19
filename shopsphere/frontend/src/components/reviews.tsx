import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api, errorMessage } from '@/lib/api';
import { useSession } from '@/hooks/session';
import { Card, Button, Select, Textarea, ErrorState } from './ui';
type Review = { reviewId: string; text: string; stars: number; at: string };
export function Reviews({ productId }: { productId: string }) {
  const qc = useQueryClient();
  const { user } = useSession();
  const path = '/reviews/' + productId;
  const reviews = useQuery({
    queryKey: ['reviews', productId],
    queryFn: () =>
      api<{ count: number; rating: number; distribution: number[]; items: Review[] }>(
        '/products/' + productId + '/reviews',
      ),
  });
  const own = useQuery({
    queryKey: ['reviews', productId, user?.id],
    enabled: user?.role === 'customer',
    queryFn: () => api<{ eligible: boolean; mine: Review | null }>(path),
  });
  const save = useMutation({
    mutationFn: ({ body, id }: { body?: object; id?: string }) =>
      api(id ? '/admin' + path + '/' + id : path, {
        method: body ? (own.data?.mine ? 'PATCH' : 'POST') : 'DELETE',
        body,
      }),
    onSuccess: async () => {
      await qc.invalidateQueries();
      toast.success('Reviews updated');
    },
    onError: (err) => toast.error(errorMessage(err)),
  });
  if (reviews.isError) return <ErrorState error={reviews.error} onRetry={() => void reviews.refetch()} />;
  if (!reviews.data) return null;
  const r = reviews.data;
  const mine = own.data?.mine;
  return (
    <section className="mt-16 space-y-5">
      <h2 className="font-display text-3xl text-ink">Customer reviews</h2>
      <div className="grid gap-6 md:grid-cols-2">
        <Card className="space-y-2 p-5">
          <p className="font-medium">
            {r.count ? r.rating.toFixed(1) + ' / 5 · ' + r.count + ' verified' : 'No reviews yet'}
          </p>
          {r.distribution.map((n, i) => (
            <div key={i} className="flex items-center gap-3 text-sm">
              <span>{5 - i} ★</span>
              <progress className="flex-1 accent-ink" value={n} max={r.count || 1} />
              {n}
            </div>
          ))}
        </Card>
        {own.isError ? (
          <ErrorState error={own.error} onRetry={() => void own.refetch()} />
        ) : own.data?.eligible ? (
          <form
            key={mine?.reviewId ?? 'new'}
            className="space-y-3 text-sm"
            onSubmit={(e) => {
              e.preventDefault();
              const data = new FormData(e.currentTarget);
              save.mutate({ body: { stars: Number(data.get('stars')), text: data.get('text') } });
            }}
          >
            <label>
              Your rating
              <Select name="stars" defaultValue={mine?.stars ?? 5}>
                {[5, 4, 3, 2, 1].map((n) => (
                  <option value={n} key={n}>
                    {n} ★
                  </option>
                ))}
              </Select>
            </label>
            <Textarea
              name="text"
              aria-label="Your review"
              required
              maxLength={2000}
              defaultValue={mine?.text}
              placeholder="What did you think of this product?"
            />
            <Button loading={save.isPending} type="submit">
              {mine ? 'Save review' : 'Post review'}
            </Button>
            {mine && (
              <Button variant="ghost" type="button" disabled={save.isPending} onClick={() => save.mutate({})}>
                Delete review
              </Button>
            )}
          </form>
        ) : (
          <p className="text-sm text-muted">Only customers who received this item can leave a review.</p>
        )}
      </div>
      {r.items.map((i) => (
        <article className="border-t border-line py-5" key={i.reviewId}>
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <strong>{i.stars} ★</strong>
            <span className="rounded-full bg-sand px-3 py-1 text-xs font-medium text-good">
              Verified Purchase
            </span>
            <time className="text-subtle">{new Date(i.at).toLocaleDateString('en-IN')}</time>
            {user?.role === 'admin' && (
              <Button
                variant="ghost"
                size="sm"
                disabled={save.isPending}
                onClick={() => {
                  if (window.confirm('Remove this review?')) save.mutate({ id: i.reviewId });
                }}
              >
                Remove review
              </Button>
            )}
          </div>
          <p className="mt-3 break-words whitespace-pre-wrap">{i.text}</p>
        </article>
      ))}
    </section>
  );
}
