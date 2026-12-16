-- Cambios de estructura aplicados por el Agente IA (ticket #1136, neura-erp-instemaq). Ya están en la base.

-- Permitir el estado 'cancelada' en notas de crédito canceladas ante la SET
alter table instemaq.nota_credito drop constraint nota_credito_estado_erp_check, add constraint nota_credito_estado_erp_check check (estado_erp in ('borrador','pendiente_envio_sifen','aprobada','rechazada','error','anulada_borrador','cancelada'));

-- Permitir eventos de cancelación en la auditoría de notas de crédito
alter table instemaq.nota_credito_evento drop constraint nota_credito_evento_tipo_check, add constraint nota_credito_evento_tipo_check check (tipo_evento in ('creacion','validacion','rechazo_negocio','cambio_estado_erp','preparacion_sifen','error','observacion_operativa','anulacion_borrador','xml_generado','xml_firmado','enviado_set','respuesta_set','aprobado','rechazado','impacto_saldo_aplicado','error_envio','cancelacion','cancelacion_rechazada'));

-- Guardar fecha y motivo de cancelación SET de la NC
alter table instemaq.nota_credito_electronica add column if not exists sifen_cancelado_at timestamptz, add column if not exists sifen_cancelacion_motivo text;
