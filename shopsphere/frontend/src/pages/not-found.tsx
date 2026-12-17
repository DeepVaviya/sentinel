import { Compass } from 'lucide-react';
import { ButtonLink, EmptyState } from '@/components/ui';

export default function NotFoundPage() {
  return (
    <div className="py-10">
      <EmptyState
        icon={Compass}
        title="This page doesn’t exist"
        description="The link may be broken or the page may have moved."
        action={<ButtonLink to="/">Back to the shop</ButtonLink>}
      />
    </div>
  );
}
