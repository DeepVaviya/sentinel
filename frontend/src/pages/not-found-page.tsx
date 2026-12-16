import { Compass } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/feedback';
import { LinkButton } from '@/components/ui/link-button';

export default function NotFoundPage() {
  return (
    <Card>
      <EmptyState
        icon={<Compass />}
        title="Page not found"
        description="This page does not exist. Planned features are listed in the sidebar and in ROADMAP.md."
        action={
          <LinkButton to="/" variant="primary">
            Back to overview
          </LinkButton>
        }
      />
    </Card>
  );
}
