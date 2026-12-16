import { useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { type z } from 'zod';
import { PROJECT_ENVIRONMENTS, projectCreateSchema, type ProjectDTO } from '@sentinel/shared';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Select, Textarea } from '@/components/ui/input';
import { ApiError, errorMessage } from '@/services/api';
import { endpoints, queryKeys } from '@/services/endpoints';

type FormIn = z.input<typeof projectCreateSchema>;
type FormOut = z.output<typeof projectCreateSchema>;

export function ProjectFormDialog({
  open,
  onOpenChange,
  project,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  project?: ProjectDTO;
  onSaved?: (project: ProjectDTO) => void;
}) {
  const qc = useQueryClient();
  const editing = !!project;
  const form = useForm<FormIn, unknown, FormOut>({
    resolver: zodResolver(projectCreateSchema),
    defaultValues: { name: '', description: '', environment: 'development' },
  });

  useEffect(() => {
    if (open) {
      form.reset({
        name: project?.name ?? '',
        description: project?.description ?? '',
        environment: project?.environment ?? 'development',
      });
    }
  }, [open, project, form]);

  const mutation = useMutation({
    mutationFn: (values: FormOut) =>
      editing ? endpoints.updateProject(project.id, values) : endpoints.createProject(values),
    onSuccess: (saved) => {
      void qc.invalidateQueries({ queryKey: queryKeys.projects });
      toast.success(editing ? 'Project updated' : `Project "${saved.name}" created`);
      onOpenChange(false);
      onSaved?.(saved);
    },
    onError: (err) => {
      if (err instanceof ApiError) {
        Object.entries(err.fieldErrors()).forEach(([k, message]) =>
          form.setError(k as keyof FormIn, { message }),
        );
      }
      toast.error(errorMessage(err));
    },
  });

  const { errors } = form.formState;
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={editing ? 'Edit project' : 'New project'}
      description={
        editing
          ? 'Update the project details.'
          : 'A project groups the telemetry, incidents and simulations of one application.'
      }
    >
      <form onSubmit={form.handleSubmit((v) => mutation.mutate(v))} className="space-y-4" noValidate>
        <Field id="project-name" label="Name" error={errors.name?.message}>
          <Input
            id="project-name"
            autoFocus
            placeholder="Checkout Platform"
            aria-invalid={!!errors.name}
            {...form.register('name')}
          />
        </Field>
        <Field id="project-env" label="Environment" error={errors.environment?.message}>
          <Select id="project-env" {...form.register('environment')}>
            {PROJECT_ENVIRONMENTS.map((e) => (
              <option key={e} value={e}>
                {e[0]!.toUpperCase() + e.slice(1)}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          id="project-desc"
          label="Description"
          error={errors.description?.message}
          hint="Optional, up to 280 characters."
        >
          <Textarea
            id="project-desc"
            rows={3}
            placeholder="What does this service do?"
            {...form.register('description')}
          />
        </Field>
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={mutation.isPending}>
            {editing ? 'Save changes' : 'Create project'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
