import { FolderKanban } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/feedback';
import { LinkButton } from '@/components/ui/link-button';

export function NoProjectState() {
  return (
    <Card>
      <EmptyState
        icon={<FolderKanban />}
        title="No project to monitor"
        description="Live metrics and simulations run per project. Create a project first."
        action={
          <LinkButton to="/projects" variant="primary">
            Go to projects
          </LinkButton>
        }
      />
    </Card>
  );
}
