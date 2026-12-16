import { Link, useNavigate } from 'react-router';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CircleAlert } from 'lucide-react';
import { toast } from 'sonner';
import type { z } from 'zod';
import { registerSchema } from '@sentinel/shared';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/input';
import { AuthLayout } from '@/layouts/auth-layout';
import { ApiError, errorMessage } from '@/services/api';
import { endpoints, queryKeys } from '@/services/endpoints';

type In = z.input<typeof registerSchema>;
type Out = z.output<typeof registerSchema>;

export default function RegisterPage() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const form = useForm<In, unknown, Out>({
    resolver: zodResolver(registerSchema),
    defaultValues: { name: '', email: '', password: '', organizationName: '' },
  });
  const register = useMutation({
    mutationFn: endpoints.register,
    onSuccess: ({ session }) => {
      qc.setQueryData(queryKeys.session, session);
      toast.success('Welcome to Sentinel', { description: 'Create a project, then start a simulation.' });
      navigate('/projects', { replace: true });
    },
    onError: (err) => {
      if (err instanceof ApiError) {
        Object.entries(err.fieldErrors()).forEach(([k, message]) =>
          form.setError(k as keyof In, { message }),
        );
        if (err.code === 'EMAIL_IN_USE') form.setError('email', { message: err.message });
      }
    },
  });
  const { errors } = form.formState;

  return (
    <AuthLayout
      title="Create your account"
      subtitle="You will be the owner of a new organization."
      footer={
        <>
          Already have an account?{' '}
          <Link to="/login" className="font-medium text-accent hover:underline">
            Sign in
          </Link>
        </>
      }
    >
      <form onSubmit={form.handleSubmit((v) => register.mutate(v))} className="space-y-4" noValidate>
        {register.error && !(register.error instanceof ApiError && register.error.status === 400) && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-lg border border-critical/30 bg-critical/8 px-3 py-2.5 text-[13px] text-critical"
          >
            <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            {errorMessage(register.error)}
          </div>
        )}
        <Field id="name" label="Full name" error={errors.name?.message}>
          <Input
            id="name"
            autoComplete="name"
            autoFocus
            aria-invalid={!!errors.name}
            {...form.register('name')}
          />
        </Field>
        <Field id="email" label="Work email" error={errors.email?.message}>
          <Input
            id="email"
            type="email"
            autoComplete="email"
            aria-invalid={!!errors.email}
            {...form.register('email')}
          />
        </Field>
        <Field
          id="password"
          label="Password"
          error={errors.password?.message}
          hint="At least 10 characters with a letter and a number."
        >
          <Input
            id="password"
            type="password"
            autoComplete="new-password"
            aria-invalid={!!errors.password}
            {...form.register('password')}
          />
        </Field>
        <Field id="organizationName" label="Organization name" error={errors.organizationName?.message}>
          <Input
            id="organizationName"
            autoComplete="organization"
            placeholder="Acme Commerce"
            aria-invalid={!!errors.organizationName}
            {...form.register('organizationName')}
          />
        </Field>
        <Button type="submit" variant="primary" size="lg" className="w-full" loading={register.isPending}>
          Create account
        </Button>
      </form>
    </AuthLayout>
  );
}
