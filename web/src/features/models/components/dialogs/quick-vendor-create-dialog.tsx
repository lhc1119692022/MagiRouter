import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Dialog } from '@/components/dialog'
import { ErrorState } from '@/components/error-state'
import { LobeIconField } from '@/components/lobe-icon-field'
import { Button } from '@/components/ui/button'
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { createServerError } from '@/lib/server-error-message'

import { createVendor } from '../../api'
import {
  vendorFormSchema,
  type Vendor,
  type VendorFormValues,
} from '../../types'
import { invalidateVendorData, vendorErrorMessage } from '../../vendor-api'

export function QuickVendorCreateDialog(props: {
  open: boolean
  onOpenChange: (open: boolean) => void
  initialValues?: Partial<
    Pick<VendorFormValues, 'name' | 'description' | 'icon'>
  > | null
  onSaved: (vendor: Vendor) => void
}) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const form = useForm({
    resolver: zodResolver(vendorFormSchema),
    defaultValues: { name: '', description: '', icon: '', version: '' },
  })

  useEffect(() => {
    if (!props.open) return
    form.reset({
      name: props.initialValues?.name ?? '',
      description: props.initialValues?.description ?? '',
      icon: props.initialValues?.icon ?? '',
      version: '',
    })
  }, [props.open, props.initialValues, form])

  const save = useMutation({
    mutationFn: async (values: VendorFormValues) => {
      const response = await createVendor(values)
      if (!response.success || !response.data) {
        throw createServerError(response, t('Operation failed'))
      }
      return response.data
    },
    onSuccess: async (vendor) => {
      await invalidateVendorData(client)
      toast.success(t('Vendor created successfully'))
      form.reset({ name: '', description: '', icon: '', version: '' })
      props.onSaved(vendor)
      props.onOpenChange(false)
    },
  })

  return (
    <Dialog
      open={props.open}
      onOpenChange={(open) => {
        if (!save.isPending) props.onOpenChange(open)
      }}
      title={t('Create Vendor')}
      description={t('Manage vendor details and linked model records.')}
      contentClassName='sm:max-w-lg'
      footer={
        <>
          <Button
            type='button'
            variant='outline'
            disabled={save.isPending}
            onClick={() => props.onOpenChange(false)}
          >
            {t('Cancel')}
          </Button>
          <Button
            type='submit'
            form='quick-vendor-create-form'
            disabled={save.isPending}
          >
            {save.isPending ? t('Saving...') : t('Save metadata')}
          </Button>
        </>
      }
    >
      <Form {...form}>
        <form
          id='quick-vendor-create-form'
          className='space-y-4'
          onSubmit={form.handleSubmit((values) => save.mutate(values))}
        >
          <FormField
            control={form.control}
            name='name'
            render={({ field }) => (
              <FormItem>
                <FormLabel required>{t('Vendor Name')}</FormLabel>
                <FormControl>
                  <Input maxLength={128} {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name='description'
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t('Description')}</FormLabel>
                <FormControl>
                  <Textarea rows={3} {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name='icon'
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t('Icon')}</FormLabel>
                <FormControl>
                  <LobeIconField
                    value={field.value ?? ''}
                    onChange={field.onChange}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          {save.isError && (
            <ErrorState description={vendorErrorMessage(save.error)} />
          )}
        </form>
      </Form>
    </Dialog>
  )
}
