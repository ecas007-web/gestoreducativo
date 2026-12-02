import React, { useState, useEffect } from 'react';
import { supabase } from '../../config.jsx';
import { mostrarToast, consultarEstudiantesMatriculados } from '../../utils.jsx';
import { useAuth } from '../../AuthContext.jsx';

const MESES = [
    { id: 1, label: 'Enero' }, { id: 2, label: 'Febrero' }, { id: 3, label: 'Marzo' },
    { id: 4, label: 'Abril' }, { id: 5, label: 'Mayo' }, { id: 6, label: 'Junio' },
    { id: 7, label: 'Julio' }, { id: 8, label: 'Agosto' }, { id: 9, label: 'Septiembre' },
    { id: 10, label: 'Octubre' }, { id: 11, label: 'Noviembre' }, { id: 12, label: 'Diciembre' }
];

export const PaymentsManager = () => {
    const { profile, session } = useAuth();
    const [loading, setLoading] = useState(true);
    const [activeTab, setActiveTab] = useState('al_dia');
    const [mesFiltro, setMesFiltro] = useState(new Date().getMonth() + 1);
    const [anioActivo, setAnioActivo] = useState(null);
    const [anioReporteId, setAnioReporteId] = useState('');

    // Data lists
    const [pagosRecientes, setPagosRecientes] = useState([]);
    const [reporteAlDia, setReporteAlDia] = useState([]);
    const [reporteEnMora, setReporteEnMora] = useState([]);
    const [totalIngresos, setTotalIngresos] = useState(0);
    const [totalTransferencia, setTotalTransferencia] = useState(0);
    const [totalEfectivo, setTotalEfectivo] = useState(0);
    const [listaAnios, setListaAnios] = useState([]);

    // Modal de registro y confirmación de borrado
    const [showModal, setShowModal] = useState(false);
    const [deletePagoId, setDeletePagoId] = useState(null);
    const [searchTerm, setSearchTerm] = useState('');
    const [searchHistorial, setSearchHistorial] = useState('');
    const [mesHistorial, setMesHistorial] = useState(new Date().getMonth() + 1);
    const [anioHistorial, setAnioHistorial] = useState('');
    const [estudiantesBuscados, setEstudiantesBuscados] = useState([]);
    const [isSearching, setIsSearching] = useState(false);

    const getInitialFormState = (defaultYearId = '') => ({
        id: null,
        anio_academico_id: defaultYearId,
        estudiante_id: '',
        estudiante_nombre: '',
        descuento_aplicado: 0,
        mes: '',
        monto_maximo_permitido: 0,
        monto: '',
        metodo_pago: 'transferencia',
        fecha_pago: new Date(new Date().getTime() - new Date().getTimezoneOffset() * 60000).toISOString().split('T')[0],
        observacion: ''
    });
    const [formData, setFormData] = useState(getInitialFormState(''));

    // Año seleccionado en reporte y año seleccionado en el modal
    const anioReporteObj = listaAnios.find(a => a.id === anioReporteId) || anioActivo || null;
    const valorPensionReporte = Number(anioReporteObj?.valor_pension || 0);

    const anioModalObj = listaAnios.find(a => a.id === formData.anio_academico_id) || anioReporteObj || anioActivo || null;
    const valorPensionModal = Number(anioModalObj?.valor_pension || 0);

    useEffect(() => {
        loadBaseData();
    }, []);

    useEffect(() => {
        if (anioReporteId && mesFiltro) {
            generarReportes();
        }
    }, [mesFiltro, anioReporteId, anioHistorial, mesHistorial, activeTab]);

    const loadBaseData = async () => {
        setLoading(true);
        try {
            const { data: todosAnios, error } = await supabase
                .from('anios_academicos')
                .select('*')
                .order('anio', { ascending: false });

            if (error) throw error;

            const loaded = todosAnios || [];
            setListaAnios(loaded);

            const active = loaded.find(a => a.estado) || loaded[0] || null;
            if (active) {
                setAnioActivo(active);
                setAnioReporteId(active.id);
                setAnioHistorial(active.id);
                setFormData(prev => ({ ...prev, anio_academico_id: active.id }));
            }
        } catch (err) {
            mostrarToast('Error al cargar datos: ' + err.message, 'error');
        } finally {
            setLoading(false);
        }
    };

    const generarReportes = async () => {
        if (!anioReporteId) return;
        setLoading(true);
        try {
            const yearObj = listaAnios.find(a => a.id === anioReporteId) || anioActivo;
            const pensionBaseAnio = Number(yearObj?.valor_pension || 0);

            // 1. Obtener estudiantes matriculados en ese año académico (incluye activo, promovido, graduado; excluye retirado)
            const estudiantes = await consultarEstudiantesMatriculados(anioReporteId, { soloActivos: false });

            // 2. Obtener todos los descuentos para el año consultado
            const { data: descuentos } = await supabase
                .from('descuentos_pensiones')
                .select('estudiante_id, monto_descuento')
                .eq('anio_academico_id', anioReporteId);
            const descuentosMap = (descuentos || []).reduce((acc, current) => {
                acc[current.estudiante_id] = Number(current.monto_descuento);
                return acc;
            }, {});

            // 3. Obtener pagos del mes y año seleccionados en el reporte
            const { data: pagosDelMes, error: pagosError } = await supabase
                .from('pagos')
                .select('estudiante_id, monto, fecha_pago, metodo_pago, id')
                .eq('anio_academico_id', anioReporteId)
                .eq('mes', mesFiltro);
            if (pagosError) throw pagosError;

            const pagosTotalesMap = (pagosDelMes || []).reduce((acc, current) => {
                if (!acc[current.estudiante_id]) {
                    acc[current.estudiante_id] = { total: 0, metodos: new Set() };
                }
                acc[current.estudiante_id].total += Number(current.monto);
                if (current.metodo_pago) acc[current.estudiante_id].metodos.add(current.metodo_pago);
                return acc;
            }, {});

            // 4. Clasificar Al día vs En mora
            let alDiaList = [];
            let enMoraList = [];
            let ingresosTotales = 0;
            let iTransferencia = 0;
            let iEfectivo = 0;

            const estudiantesIds = new Set(estudiantes.map(e => e.id));
            (pagosDelMes || []).forEach(pago => {
                if (estudiantesIds.has(pago.estudiante_id)) {
                    const monto = Number(pago.monto);
                    if (pago.metodo_pago === 'transferencia') iTransferencia += monto;
                    else if (pago.metodo_pago === 'efectivo') iEfectivo += monto;
                }
            });

            estudiantes.forEach(est => {
                const pensionEstudiante = Math.max(0, pensionBaseAnio - (descuentosMap[est.id] || 0));
                const infoPago = pagosTotalesMap[est.id] || { total: 0, metodos: new Set() };
                const pagoTotalMes = infoPago.total;
                const metodosPago = Array.from(infoPago.metodos).join(', ') || '-';

                ingresosTotales += pagoTotalMes;

                const estRecord = {
                    ...est,
                    pensionEsperada: pensionEstudiante,
                    pagoRealizado: pagoTotalMes,
                    saldoPendiente: Math.max(0, pensionEstudiante - pagoTotalMes),
                    metodoPago: metodosPago
                };

                if (pagoTotalMes >= pensionEstudiante) {
                    alDiaList.push(estRecord);
                } else {
                    enMoraList.push(estRecord);
                }
            });

            setReporteAlDia(alDiaList);
            setReporteEnMora(enMoraList);
            setTotalIngresos(ingresosTotales);
            setTotalTransferencia(iTransferencia);
            setTotalEfectivo(iEfectivo);

            // Historial de pagos con filtros propios
            let query = supabase
                .from('pagos')
                .select(`
                    id, monto, fecha_pago, metodo_pago, mes, anio, anio_academico_id, observacion, estudiante_id, created_at, registrado_por,
                    estudiantes(nombres, apellidos)
                `)
                .order('created_at', { ascending: false });

            if (anioHistorial) {
                query = query.eq('anio_academico_id', anioHistorial);
            }
            if (mesHistorial !== '') {
                query = query.eq('mes', mesHistorial);
            }

            const { data: todosPagos } = await query;

            if (todosPagos && todosPagos.length > 0) {
                const registradoresIds = [...new Set(todosPagos.map(p => p.registrado_por).filter(Boolean))];
                if (registradoresIds.length > 0) {
                    const { data: profilesData } = await supabase
                        .from('profiles')
                        .select('id, nombres, apellidos')
                        .in('id', registradoresIds);

                    const profilesMap = (profilesData || []).reduce((acc, curr) => {
                        acc[curr.id] = curr;
                        return acc;
                    }, {});

                    const pagosEnriquecidos = todosPagos.map(p => ({
                        ...p,
                        perfil_registrador: profilesMap[p.registrado_por] || null
                    }));
                    setPagosRecientes(pagosEnriquecidos);
                } else {
                    setPagosRecientes(todosPagos);
                }
            } else {
                setPagosRecientes([]);
            }
        } catch (err) {
            mostrarToast('Error al generar reportes: ' + err.message, 'error');
        } finally {
            setLoading(false);
        }
    };

    const handleEditPago = async (pago) => {
        const targetAnioId = pago.anio_academico_id || anioReporteId || anioActivo?.id || '';
        let descuentoEst = 0;
        if (pago.estudiante_id && targetAnioId) {
            const { data: desc } = await supabase
                .from('descuentos_pensiones')
                .select('monto_descuento')
                .eq('estudiante_id', pago.estudiante_id)
                .eq('anio_academico_id', targetAnioId)
                .maybeSingle();
            descuentoEst = Number(desc?.monto_descuento || 0);
        }

        const estNombre = `${pago.estudiantes?.nombres || ''} ${pago.estudiantes?.apellidos || ''}`.trim();
        setFormData({
            id: pago.id,
            anio_academico_id: targetAnioId,
            estudiante_id: pago.estudiante_id,
            estudiante_nombre: estNombre,
            descuento_aplicado: descuentoEst,
            mes: pago.mes,
            monto_maximo_permitido: 9999999,
            monto: pago.monto,
            metodo_pago: pago.metodo_pago,
            fecha_pago: pago.fecha_pago,
            observacion: pago.observacion || ''
        });
        setShowModal(true);
    };

    const handleConfirmDeletePago = async () => {
        if (!deletePagoId) return;
        setLoading(true);
        try {
            const { error } = await supabase.from('pagos').delete().eq('id', deletePagoId);
            if (error) throw error;

            mostrarToast('Pago eliminado correctamente', 'success');
            setDeletePagoId(null);
            generarReportes();
        } catch (err) {
            mostrarToast('Error al eliminar pago: ' + err.message, 'error');
        } finally {
            setLoading(false);
        }
    };

    const verHistorialEstudiante = (est) => {
        setSearchHistorial(`${est.nombres || ''} ${est.apellidos || ''}`.trim());
        setMesHistorial('');
        setAnioHistorial(anioReporteId || '');
        setActiveTab('recientes');
    };

    // Autocomplete para el formulario de pago filtrando por los matriculados del año seleccionado en el modal
    useEffect(() => {
        if (searchTerm.trim().length < 2 || !formData.anio_academico_id) {
            setEstudiantesBuscados([]);
            return;
        }

        const searchTimer = setTimeout(async () => {
            setIsSearching(true);
            try {
                const matriculadosAnio = await consultarEstudiantesMatriculados(formData.anio_academico_id, { soloActivos: false });
                const term = searchTerm.toLowerCase().trim();

                const matches = matriculadosAnio.filter(est => {
                    const texto = `${est.nombres || ''} ${est.apellidos || ''} ${est.numero_documento || ''} ${est.cursos?.nombre || ''}`.toLowerCase();
                    return texto.includes(term);
                }).slice(0, 8);

                if (matches.length > 0) {
                    const ids = matches.map(d => d.id);
                    const { data: descData } = await supabase
                        .from('descuentos_pensiones')
                        .select('estudiante_id, monto_descuento')
                        .eq('anio_academico_id', formData.anio_academico_id)
                        .in('estudiante_id', ids);
                    const descMap = (descData || []).reduce((acc, cur) => {
                        acc[cur.estudiante_id] = Number(cur.monto_descuento || 0);
                        return acc;
                    }, {});

                    const enrichedData = matches.map(est => ({
                        ...est,
                        descuento: Number(descMap[est.id] || 0)
                    }));
                    setEstudiantesBuscados(enrichedData);
                } else {
                    setEstudiantesBuscados([]);
                }
            } catch (err) {
                console.error(err);
            } finally {
                setIsSearching(false);
            }
        }, 250);

        return () => clearTimeout(searchTimer);
    }, [searchTerm, formData.anio_academico_id]);

    // Recalcular saldo pendiente si cambia el estudiante, el mes o el año académico en el modal
    useEffect(() => {
        const fetchPagosMes = async () => {
            if (!formData.estudiante_id || !formData.mes || !formData.anio_academico_id) return;
            try {
                const { data, error } = await supabase
                    .from('pagos')
                    .select('id, monto')
                    .eq('estudiante_id', formData.estudiante_id)
                    .eq('anio_academico_id', formData.anio_academico_id)
                    .eq('mes', formData.mes);

                if (error) throw error;
                const totalPagadoSinActual = (data || [])
                    .filter(p => p.id !== formData.id)
                    .reduce((sum, p) => sum + Number(p.monto), 0);

                const pEsperada = Math.max(0, valorPensionModal - (formData.descuento_aplicado || 0));
                const maxPermitido = Math.max(0, pEsperada - totalPagadoSinActual);

                setFormData(prev => {
                    const debeActualizarMonto = !prev.id && (!prev.monto || Number(prev.monto) <= 0);
                    if (prev.monto_maximo_permitido !== maxPermitido || debeActualizarMonto) {
                        return {
                            ...prev,
                            monto_maximo_permitido: maxPermitido,
                            monto: debeActualizarMonto ? maxPermitido : prev.monto
                        };
                    }
                    return prev;
                });
            } catch (err) {
                console.error('Error fetching student payments for month:', err);
            }
        };
        fetchPagosMes();
    }, [formData.estudiante_id, formData.mes, formData.anio_academico_id, valorPensionModal, formData.descuento_aplicado, formData.id]);

    const handleChangeModalYear = (nuevoAnioId) => {
        setFormData(prev => ({
            ...prev,
            anio_academico_id: nuevoAnioId,
            estudiante_id: '',
            estudiante_nombre: '',
            descuento_aplicado: 0,
            monto_maximo_permitido: 0,
            monto: '',
            mes: ''
        }));
        setSearchTerm('');
        setEstudiantesBuscados([]);
    };

    const handleSelectEstudianteParaPago = (est) => {
        const pEsperada = Math.max(0, valorPensionModal - (est.descuento || 0));
        setFormData(prev => ({
            ...prev,
            estudiante_id: est.id,
            estudiante_nombre: `${est.nombres} ${est.apellidos} - ${est.cursos?.nombre || 'Sin curso'} (${anioModalObj?.anio || ''})`,
            descuento_aplicado: est.descuento || 0,
            monto_maximo_permitido: pEsperada,
            monto: '',
            mes: ''
        }));
        setSearchTerm('');
        setEstudiantesBuscados([]);
    };

    const handleRegistrarPago = async (e) => {
        e.preventDefault();
        if (!formData.estudiante_id) return mostrarToast('Seleccione un estudiante', 'warning');
        if (!anioModalObj) return mostrarToast('Seleccione un año académico válido', 'warning');
        if (Number(formData.monto) > formData.monto_maximo_permitido) {
            return mostrarToast(`El valor a cancelar no puede ser mayor al saldo de la pensión (${formData.monto_maximo_permitido})`, 'error');
        }

        setLoading(true);
        try {
            const payload = {
                estudiante_id: formData.estudiante_id,
                anio_academico_id: anioModalObj.id,
                mes: parseInt(formData.mes, 10),
                anio: anioModalObj.anio,
                monto: parseFloat(formData.monto),
                metodo_pago: formData.metodo_pago,
                fecha_pago: formData.fecha_pago,
                estado: 'pagado',
                observacion: formData.observacion,
                registrado_por: session?.user?.id || profile?.id || null
            };

            if (formData.id) {
                const { error } = await supabase.from('pagos').update(payload).eq('id', formData.id);
                if (error) throw error;
                mostrarToast('Pago actualizado correctamente', 'success');
            } else {
                const { error } = await supabase.from('pagos').insert([payload]);
                if (error) throw error;
                mostrarToast(`Pago registrado correctamente para el año ${anioModalObj.anio}`, 'success');
            }

            setShowModal(false);
            generarReportes();
        } catch (err) {
            mostrarToast('Error al procesar pago: ' + err.message, 'error');
        } finally {
            setLoading(false);
        }
    };

    const exportarMoraExcel = () => {
        if (reporteEnMora.length === 0) return mostrarToast('No hay datos para exportar', 'warning');

        const mesNombre = MESES.find(m => m.id === mesFiltro)?.label || 'Mes';
        const anioNom = anioReporteObj?.anio || 'Año';

        let csvContent = "Grado;Nombre y Apellido;Saldo en Mora;Mes;Año\n";

        reporteEnMora.forEach(est => {
            const nombreCompleto = `${est.nombres} ${est.apellidos}`;
            const grado = est.cursos?.nombre || 'Sin Grado';
            const saldo = est.saldoPendiente;
            csvContent += `${grado};${nombreCompleto};${saldo};${mesNombre};${anioNom}\n`;
        });

        const blob = new Blob(["\ufeff" + csvContent], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.setAttribute("href", url);
        link.setAttribute("download", `estudiantes_en_mora_${mesNombre}_${anioNom}.csv`);
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
    };

    return (
        <div className="space-y-6">
            <div className="flex items-center justify-between flex-wrap gap-4">
                <div>
                    <h2 className="text-2xl font-black text-slate-800">Pagos de Pensiones</h2>
                    <p className="text-slate-500">Registra y consulta el estado de cuentas de los estudiantes por año lectivo.</p>
                </div>
                <button onClick={() => {
                    setFormData(getInitialFormState(anioReporteId || anioActivo?.id || ''));
                    setSearchTerm('');
                    setShowModal(true);
                }} className="btn btn-primary">
                    <span className="material-symbols-outlined">payments</span> Registrar Pago
                </button>
            </div>

            <div className="card p-0 overflow-hidden">
                <div className="p-4 border-b border-slate-100 flex items-center justify-between bg-slate-50 flex-wrap gap-4">
                    <div className="flex bg-slate-200/50 p-1 rounded-lg">
                        <button onClick={() => setActiveTab('al_dia')} className={`px-4 py-2 font-medium text-sm transition-all rounded-md ${activeTab === 'al_dia' ? 'bg-white text-emerald-600 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}>
                            Estudiantes Al Día
                        </button>
                        <button onClick={() => setActiveTab('en_mora')} className={`px-4 py-2 font-medium text-sm transition-all rounded-md ${activeTab === 'en_mora' ? 'bg-white text-rose-600 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}>
                            Estudiantes En Mora
                        </button>
                        <button onClick={() => setActiveTab('recientes')} className={`px-4 py-2 font-medium text-sm transition-all rounded-md ${activeTab === 'recientes' ? 'bg-white text-blue-600 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}>
                            Todos los Pagos
                        </button>
                    </div>

                    <div className="flex items-center gap-3 flex-wrap">
                        {activeTab !== 'recientes' && (
                            <>
                                <div className="flex items-center gap-2">
                                    <label className="text-sm font-medium text-slate-600 whitespace-nowrap">Año:</label>
                                    <select
                                        className="form-input text-sm py-1.5 font-bold"
                                        value={anioReporteId}
                                        onChange={(e) => setAnioReporteId(e.target.value)}
                                    >
                                        {listaAnios.map(a => (
                                            <option key={a.id} value={a.id}>
                                                {a.anio} {a.estado ? '(Activo)' : ''}
                                            </option>
                                        ))}
                                    </select>
                                </div>
                                <div className="flex items-center gap-2">
                                    <label className="text-sm font-medium text-slate-600 whitespace-nowrap">Mes reporte:</label>
                                    <select className="form-input text-sm py-1.5" value={mesFiltro} onChange={(e) => setMesFiltro(Number(e.target.value))}>
                                        {MESES.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}
                                    </select>
                                </div>
                            </>
                        )}
                        {activeTab === 'recientes' && (
                            <div className="flex items-center gap-3 flex-wrap">
                                <div className="flex items-center gap-2">
                                    <label className="text-sm font-medium text-slate-600 whitespace-nowrap">Año:</label>
                                    <select className="form-input text-sm py-1.5" value={anioHistorial} onChange={(e) => setAnioHistorial(e.target.value)}>
                                        <option value="">Todos los años</option>
                                        {listaAnios.map(a => <option key={a.id} value={a.id}>{a.anio}</option>)}
                                    </select>
                                </div>
                                <div className="flex items-center gap-2">
                                    <label className="text-sm font-medium text-slate-600 whitespace-nowrap">Mes:</label>
                                    <select className="form-input text-sm py-1.5" value={mesHistorial} onChange={(e) => setMesHistorial(e.target.value === '' ? '' : Number(e.target.value))}>
                                        <option value="">Todos los meses</option>
                                        {MESES.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}
                                    </select>
                                </div>
                                <div className="flex items-center gap-2 ml-2">
                                    <span className="material-symbols-outlined text-slate-400 text-sm">search</span>
                                    <input
                                        type="text"
                                        placeholder="Buscar por estudiante..."
                                        className="form-input text-sm py-1.5 w-64"
                                        value={searchHistorial}
                                        onChange={(e) => setSearchHistorial(e.target.value)}
                                    />
                                    {searchHistorial && (
                                        <button onClick={() => setSearchHistorial('')} className="text-slate-400 hover:text-slate-600">
                                            <span className="material-symbols-outlined text-sm">close</span>
                                        </button>
                                    )}
                                </div>
                            </div>
                        )}
                        {activeTab === 'al_dia' && (
                            <div className="flex gap-3 flex-wrap">
                                <div className="bg-slate-50 text-slate-700 border border-slate-200 px-3 py-1.5 rounded-lg flex flex-col items-end">
                                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Efectivo</span>
                                    <span className="text-sm font-black">${totalEfectivo.toLocaleString()}</span>
                                </div>
                                <div className="bg-slate-50 text-slate-700 border border-slate-200 px-3 py-1.5 rounded-lg flex flex-col items-end">
                                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Transferencia</span>
                                    <span className="text-sm font-black">${totalTransferencia.toLocaleString()}</span>
                                </div>
                                <div className="bg-emerald-50 text-emerald-700 border border-emerald-200 px-4 py-1.5 rounded-lg flex flex-col items-end shadow-sm">
                                    <span className="text-xs font-bold uppercase tracking-wider">Total Mes ({anioReporteObj?.anio})</span>
                                    <span className="text-lg font-black">${totalIngresos.toLocaleString()}</span>
                                </div>
                            </div>
                        )}
                        {activeTab === 'en_mora' && (
                            <div className="flex items-center gap-3 flex-wrap">
                                <div className="bg-rose-50 text-rose-700 border border-rose-200 px-4 py-1.5 rounded-lg flex flex-col items-end shadow-sm">
                                    <span className="text-xs font-bold uppercase tracking-wider">Saldo en Contra ({anioReporteObj?.anio})</span>
                                    <span className="text-lg font-black">
                                        ${reporteEnMora.reduce((sum, est) => sum + est.saldoPendiente, 0).toLocaleString()}
                                    </span>
                                </div>
                                <button
                                    onClick={exportarMoraExcel}
                                    className="btn btn-ghost text-emerald-700 border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 flex items-center gap-2"
                                >
                                    <span className="material-symbols-outlined">description</span>
                                    Exportar a Excel
                                </button>
                            </div>
                        )}
                    </div>
                </div>

                <div className="table-wrapper">
                    {activeTab === 'al_dia' && (
                        <table className="data-table">
                            <thead>
                                <tr>
                                    <th>Estudiante</th>
                                    <th>Documento / Grado ({anioReporteObj?.anio})</th>
                                    <th>Pensión Esperada</th>
                                    <th>Total Pagado (Mes)</th>
                                    <th>Método de Pago</th>
                                    <th className="text-right">Acciones</th>
                                </tr>
                            </thead>
                            <tbody>
                                {reporteAlDia.length === 0 ? (
                                    <tr><td colSpan="6" className="text-center py-8 text-slate-500">Ningún estudiante se encuentra al día en este mes ({anioReporteObj?.anio}).</td></tr>
                                ) : reporteAlDia.map(est => (
                                    <tr key={est.id}>
                                        <td>
                                            <div className="font-bold text-slate-800">{est.nombres} {est.apellidos}</div>
                                        </td>
                                        <td>
                                            <div className="text-sm text-slate-600 font-medium">{est.numero_documento}</div>
                                            <div className="text-xs text-slate-400">{est.cursos?.nombre || 'Sin grado'}</div>
                                        </td>
                                        <td>
                                            <span className="text-sm text-slate-500">${est.pensionEsperada.toLocaleString()}</span>
                                        </td>
                                        <td>
                                            <div className="font-bold text-emerald-600">${est.pagoRealizado.toLocaleString()}</div>
                                        </td>
                                        <td>
                                            <span className="text-xs font-medium capitalize text-slate-600 bg-slate-100 px-2 py-1 rounded-md">
                                                {est.metodoPago}
                                            </span>
                                        </td>
                                        <td className="text-right">
                                            <button onClick={() => verHistorialEstudiante(est)} className="btn btn-ghost btn-sm text-blue-600 p-1" title="Ver Historial">
                                                <span className="material-symbols-outlined !text-lg">history</span>
                                            </button>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    )}

                    {activeTab === 'en_mora' && (
                        <table className="data-table">
                            <thead>
                                <tr>
                                    <th>Estudiante</th>
                                    <th>Documento / Grado ({anioReporteObj?.anio})</th>
                                    <th>Pensión Esperada</th>
                                    <th>Abono del Mes</th>
                                    <th>Saldo en Contra</th>
                                    <th className="text-right">Acciones</th>
                                </tr>
                            </thead>
                            <tbody>
                                {reporteEnMora.length === 0 ? (
                                    <tr><td colSpan="6" className="text-center py-8 text-slate-500">No hay estudiantes en mora en este mes ({anioReporteObj?.anio}).</td></tr>
                                ) : reporteEnMora.map(est => (
                                    <tr key={est.id}>
                                        <td>
                                            <div className="font-bold text-slate-800">{est.nombres} {est.apellidos}</div>
                                        </td>
                                        <td>
                                            <div className="text-sm text-slate-600 font-medium">{est.numero_documento}</div>
                                            <div className="text-xs text-slate-400">{est.cursos?.nombre || 'Sin grado'}</div>
                                        </td>
                                        <td>
                                            <span className="text-sm text-slate-500">${est.pensionEsperada.toLocaleString()}</span>
                                        </td>
                                        <td>
                                            <div className="font-medium text-slate-700">${est.pagoRealizado.toLocaleString()}</div>
                                        </td>
                                        <td>
                                            <span className="font-bold text-rose-600 bg-rose-50 px-2 py-1 rounded-md">
                                                - ${est.saldoPendiente.toLocaleString()}
                                            </span>
                                        </td>
                                        <td className="text-right">
                                            <button onClick={() => verHistorialEstudiante(est)} className="btn btn-ghost btn-sm text-blue-600 p-1" title="Ver Historial">
                                                <span className="material-symbols-outlined !text-lg">history</span>
                                            </button>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    )}

                    {activeTab === 'recientes' && (
                        <table className="data-table">
                            <thead>
                                <tr>
                                    <th>Estudiante</th>
                                    <th>Fecha y Método</th>
                                    <th>Mes / Año Pagado</th>
                                    <th>Monto</th>
                                    <th>Registro</th>
                                    <th>Obs.</th>
                                    <th className="text-right">Acciones</th>
                                </tr>
                            </thead>
                            <tbody>
                                {(() => {
                                    const filtrados = pagosRecientes.filter(p => {
                                        const search = searchHistorial.toLowerCase();
                                        const completo = `${p.estudiantes?.nombres || ''} ${p.estudiantes?.apellidos || ''}`.toLowerCase();
                                        return completo.includes(search);
                                    });

                                    if (filtrados.length === 0) {
                                        return <tr><td colSpan="7" className="text-center py-8 text-slate-500">No se encontraron pagos con los filtros seleccionados (Mes, Año, Estudiante).</td></tr>;
                                    }

                                    return filtrados.map(p => (
                                        <tr key={p.id}>
                                            <td>
                                                <div className="font-bold text-slate-800 text-xl">{p.estudiantes?.nombres} {p.estudiantes?.apellidos}</div>
                                            </td>
                                            <td>
                                                <div className="text-sm font-medium text-slate-700">{p.fecha_pago}</div>
                                                <div className="text-xs capitalize flex items-center gap-1 text-slate-500 mt-1">
                                                    <span className="material-symbols-outlined text-[14px]">{p.metodo_pago === 'efectivo' ? 'payments' : 'account_balance'}</span>
                                                    {p.metodo_pago}
                                                </div>
                                            </td>
                                            <td>
                                                <div className="flex items-center gap-1.5">
                                                    <span className="badge badge-primary">{MESES.find(m => m.id === p.mes)?.label}</span>
                                                    <span className="text-xs font-bold text-slate-500 bg-slate-100 px-2 py-0.5 rounded">
                                                        {p.anio || listaAnios.find(a => a.id === p.anio_academico_id)?.anio || ''}
                                                    </span>
                                                </div>
                                            </td>
                                            <td>
                                                <div className="font-bold text-emerald-600">${Number(p.monto).toLocaleString()}</div>
                                            </td>
                                            <td>
                                                <div className="text-xs font-bold text-slate-800 uppercase tracking-tighter">
                                                    {p.perfil_registrador
                                                        ? `${p.perfil_registrador.nombres} ${p.perfil_registrador.apellidos}`
                                                        : ((p.registrado_por === session?.user?.id || p.registrado_por === profile?.id)
                                                            ? `${profile?.nombres || ''} ${profile?.apellidos || ''}`.trim() || 'Tú'
                                                            : (p.registrado_por ? 'Usuario' : `${profile?.nombres || ''} ${profile?.apellidos || ''}`.trim() || 'Usuario'))}
                                                </div>
                                                <div className="text-xs text-slate-800">
                                                    {p.created_at ? new Date(p.created_at).toLocaleString('es-CO', {
                                                        day: '2-digit',
                                                        month: '2-digit',
                                                        year: 'numeric',
                                                        hour: '2-digit',
                                                        minute: '2-digit'
                                                    }) : '-'}
                                                </div>
                                            </td>
                                            <td className="text-slate-500 text-xs max-w-[150px] truncate">{p.observacion || '-'}</td>
                                            <td className="text-right">
                                                <div className="flex justify-end gap-1">
                                                    <button onClick={() => handleEditPago(p)} className="btn btn-ghost btn-sm text-blue-600 p-1" title="Editar Pago">
                                                        <span className="material-symbols-outlined !text-lg">edit</span>
                                                    </button>
                                                    <button onClick={() => setDeletePagoId(p.id)} className="btn btn-ghost btn-sm text-rose-600 p-1" title="Eliminar Pago">
                                                        <span className="material-symbols-outlined !text-lg">delete</span>
                                                    </button>
                                                </div>
                                            </td>
                                        </tr>
                                    ));
                                })()}
                            </tbody>
                        </table>
                    )}
                </div>
            </div>

            {/* Modal Confirmación Eliminar Pago */}
            {deletePagoId && (
                <div className="modal-backdrop z-[110]">
                    <div className="modal !max-w-md animate-fadeInUp">
                        <div className="modal-header">
                            <h3 className="modal-title text-rose-600 flex items-center gap-2">
                                <span className="material-symbols-outlined">warning</span>
                                Eliminar Pago
                            </h3>
                            <button onClick={() => setDeletePagoId(null)} className="btn btn-ghost btn-sm">
                                <span className="material-symbols-outlined">close</span>
                            </button>
                        </div>
                        <div className="modal-body">
                            <p className="text-slate-600 font-medium">
                                ¿Está seguro de eliminar este registro de pago? Esta acción no se puede deshacer.
                            </p>
                        </div>
                        <div className="modal-footer">
                            <button type="button" onClick={() => setDeletePagoId(null)} className="btn btn-ghost">Cancelar</button>
                            <button type="button" onClick={handleConfirmDeletePago} className="btn bg-rose-600 hover:bg-rose-700 text-white" disabled={loading}>
                                Eliminar Pago
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Modal Registro de Pago */}
            {showModal && (
                <div className="modal-backdrop z-[100] flex items-center justify-center p-4">
                    <div className="bg-white rounded-[1.6rem] shadow-[0_20px_60px_rgba(0,0,0,0.15)] flex flex-col w-full max-w-7xl max-h-[90vh] overflow-hidden animate-zoomIn">
                        {/* Header */}
                        <div className="p-6 border-b border-slate-200 flex justify-between items-center bg-slate-50 shrink-0">
                            <div>
                                <h3 className="text-xl font-black text-slate-800">{formData.id ? 'Editar Pago de Pensión' : 'Registrar Pago de Pensión'}</h3>
                                <p className="text-sm text-slate-500 mt-1">Seleccione el año lectivo (p. ej. 2026 o 2027), busque al estudiante y registre su pago.</p>
                            </div>
                            <button onClick={() => setShowModal(false)} className="text-slate-400 hover:text-slate-600 bg-white shadow-sm p-1.5 rounded-lg border border-slate-200 transition-colors">
                                <span className="material-symbols-outlined block">close</span>
                            </button>
                        </div>

                        {/* Body Scrollable Area */}
                        <div className="p-6 overflow-y-auto w-full flex-1 bg-white">
                            <form onSubmit={handleRegistrarPago}>
                                <div className="grid grid-cols-1 md:grid-cols-12 gap-8 items-start">
                                    {/* Left Column: Year + Search & Student Info */}
                                    <div className="md:col-span-5 space-y-5">
                                        <div className="form-group">
                                            <label className="form-label text-sm font-bold text-indigo-700">Año Académico a Pagar</label>
                                            <select
                                                className="form-input w-full font-bold bg-indigo-50/50 border-indigo-200"
                                                value={formData.anio_academico_id}
                                                onChange={e => handleChangeModalYear(e.target.value)}
                                                disabled={Boolean(formData.id)}
                                                required
                                            >
                                                {listaAnios.map(a => (
                                                    <option key={a.id} value={a.id}>
                                                        Año {a.anio} {a.estado ? '(Activo)' : ''} — Pensión: ${Number(a.valor_pension || 0).toLocaleString()}
                                                    </option>
                                                ))}
                                            </select>
                                        </div>

                                        {!formData.estudiante_id && (
                                            <div className="form-group relative">
                                                <label className="form-label text-sm">Buscar Estudiante (Matriculado en {anioModalObj?.anio})</label>
                                                <div className="relative shadow-sm rounded-lg">
                                                    <span className="absolute left-3 top-1/2 -translate-y-1/2 material-symbols-outlined text-slate-400">search</span>
                                                    <input
                                                        type="text"
                                                        className="form-input pl-10 w-full bg-slate-50 focus:bg-white"
                                                        placeholder="Buscar por grado, nombre o documento..."
                                                        value={searchTerm}
                                                        onChange={e => setSearchTerm(e.target.value)}
                                                        autoFocus
                                                    />
                                                    {isSearching && <span className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 border-2 border-blue-600 border-t-transparent rounded-full animate-spin"></span>}

                                                    {estudiantesBuscados.length > 0 && searchTerm.trim().length >= 2 && (
                                                        <ul className="absolute top-full left-0 z-50 w-full bg-white border border-slate-200 rounded-xl shadow-[0_10px_40px_rgba(0,0,0,0.1)] max-h-60 overflow-y-auto divide-y divide-slate-100">
                                                            {estudiantesBuscados.map(est => (
                                                                <li
                                                                    key={est.id}
                                                                    className="p-3 hover:bg-slate-50 cursor-pointer transition-colors"
                                                                    onClick={() => handleSelectEstudianteParaPago(est)}
                                                                >
                                                                    <div className="flex justify-between items-start gap-3">
                                                                        <div>
                                                                            <div className="font-bold text-slate-800 text-base md:text-lg leading-tight">{est.nombres} {est.apellidos}</div>
                                                                            <div className="text-sm text-slate-500 flex flex-wrap gap-2 mt-2">
                                                                                <span className="bg-slate-100 px-2 rounded text-slate-600 font-medium">{est.numero_documento}</span>
                                                                                <span className="bg-blue-50 text-blue-700 font-medium px-2 rounded">{est.cursos?.nombre || 'Sin grado'}</span>
                                                                            </div>
                                                                        </div>
                                                                        {est.descuento > 0 && (
                                                                            <span className="shrink-0 text-[10px] font-bold text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded-full border border-emerald-200">
                                                                                Desc. Aplicado
                                                                            </span>
                                                                        )}
                                                                    </div>
                                                                </li>
                                                            ))}
                                                        </ul>
                                                    )}
                                                </div>
                                                <div className="mt-4 p-4 bg-slate-50 rounded-xl border border-dashed border-slate-300 flex flex-col items-center justify-center text-center gap-2 text-slate-400 min-h-[120px]">
                                                    <span className="material-symbols-outlined text-4xl opacity-50">person_search</span>
                                                    <span className="text-sm">Busca por grado, nombre o documento entre los matriculados de {anioModalObj?.anio}.</span>
                                                </div>
                                            </div>
                                        )}

                                        {formData.estudiante_id && (
                                            <div className="bg-blue-50/50 border border-blue-100 p-5 rounded-2xl relative overflow-hidden group shadow-sm">
                                                <div className="absolute top-0 right-0 w-32 h-32 bg-blue-100 rounded-full blur-3xl -mr-10 -mt-10 opacity-60"></div>
                                                <div className="relative z-10">
                                                    <div className="flex justify-between items-center mb-3">
                                                        <span className="text-[10px] font-bold text-blue-600 uppercase tracking-widest bg-blue-100 px-2 py-0.5 rounded-full">Estudiante Seleccionado</span>
                                                        {!formData.id && (
                                                            <button type="button" onClick={() => setFormData({ ...formData, estudiante_id: '', estudiante_nombre: '' })} className="text-xs font-bold text-slate-500 hover:text-slate-800 bg-white border border-slate-200 rounded-md px-2 py-1 shadow-sm transition-colors flex items-center gap-1">
                                                                <span className="material-symbols-outlined text-[14px]">refresh</span> Cambiar
                                                            </button>
                                                        )}
                                                    </div>
                                                    <h4 className="font-black text-slate-800 text-lg leading-tight mb-4">{formData.estudiante_nombre}</h4>

                                                    <div className="bg-white p-3 rounded-xl border border-slate-100 shadow-sm">
                                                        <span className="text-xs font-medium text-slate-500 block mb-1">Saldo Máximo a Cancelar ({anioModalObj?.anio}):</span>
                                                        <div className="flex items-end gap-2">
                                                            <span className="text-2xl font-black text-rose-600 leading-none">${formData.monto_maximo_permitido.toLocaleString()}</span>
                                                            {formData.descuento_aplicado > 0 && (
                                                                <span className="text-[10px] font-bold text-emerald-600 bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-100 mb-0.5">Descuento activo</span>
                                                            )}
                                                        </div>
                                                    </div>
                                                </div>
                                            </div>
                                        )}
                                    </div>

                                    {/* Right Column: Payment Form */}
                                    <div className={`md:col-span-7 space-y-5 transition-opacity duration-300 ${!formData.estudiante_id ? 'opacity-40 pointer-events-none grayscale' : 'opacity-100'}`}>
                                        <div className="grid grid-cols-2 gap-5">
                                            <div className="form-group">
                                                <label className="form-label text-sm">Mes a Cancelar ({anioModalObj?.anio})</label>
                                                <select
                                                    className="form-input w-full shadow-sm bg-slate-50 focus:bg-white"
                                                    value={formData.mes}
                                                    onChange={e => setFormData({ ...formData, mes: e.target.value })}
                                                    required
                                                >
                                                    <option value="" disabled>Seleccione Mes</option>
                                                    {MESES.map(m => (
                                                        <option key={m.id} value={m.id}>{m.label}</option>
                                                    ))}
                                                </select>
                                            </div>
                                            <div className="form-group relative group">
                                                <label className="form-label text-sm text-emerald-700">Valor a Registrar</label>
                                                <div className="relative shadow-sm rounded-lg">
                                                    <span className="absolute left-3 top-1/2 -translate-y-1/2 font-bold text-emerald-600 text-lg">$</span>
                                                    <input
                                                        type="number"
                                                        required
                                                        min="0"
                                                        max={formData.monto_maximo_permitido > 0 ? formData.monto_maximo_permitido : undefined}
                                                        className="form-input pl-8 w-full font-black text-xl text-emerald-700 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100 transition-all bg-emerald-50/50"
                                                        value={formData.monto}
                                                        onChange={e => setFormData({ ...formData, monto: e.target.value })}
                                                    />
                                                </div>
                                                {Number(formData.monto) > formData.monto_maximo_permitido && (
                                                    <p className="text-xs text-rose-500 font-medium mt-1.5 flex items-center gap-1">
                                                        <span className="material-symbols-outlined text-[14px]">error</span>
                                                        El valor excede el saldo actual que es: ${formData.monto_maximo_permitido.toLocaleString()}
                                                    </p>
                                                )}
                                            </div>
                                        </div>

                                        <div className="grid grid-cols-2 gap-5">
                                            <div className="form-group">
                                                <label className="form-label text-sm">Método de Pago</label>
                                                <select
                                                    className="form-input w-full shadow-sm"
                                                    value={formData.metodo_pago}
                                                    onChange={e => setFormData({ ...formData, metodo_pago: e.target.value })}
                                                    required
                                                >
                                                    <option value="transferencia">Transferencia Bancaria (o PSE)</option>
                                                    <option value="efectivo">Efectivo Físico</option>
                                                </select>
                                            </div>
                                            <div className="form-group">
                                                <label className="form-label text-sm">Fecha de Transacción</label>
                                                <input
                                                    type="date"
                                                    className="form-input w-full shadow-sm"
                                                    value={formData.fecha_pago}
                                                    onChange={e => setFormData({ ...formData, fecha_pago: e.target.value })}
                                                    max={new Date().toISOString().split('T')[0]}
                                                    required
                                                />
                                            </div>
                                        </div>

                                        <div className="form-group">
                                            <label className="form-label text-sm">Observación (Opcional)</label>
                                            <textarea
                                                className="form-input w-full min-h-[80px] shadow-sm resize-none"
                                                placeholder="Por ej. Número de aprobación del banco, nombres del depositante real..."
                                                value={formData.observacion}
                                                onChange={e => setFormData({ ...formData, observacion: e.target.value })}
                                            />
                                        </div>
                                    </div>
                                </div>

                                <div className="flex justify-end gap-3 pt-6 mt-8 border-t border-slate-100">
                                    <button type="button" onClick={() => setShowModal(false)} className="btn btn-ghost border border-slate-200 hover:bg-slate-100">Cancelar Operación</button>
                                    <button type="submit" className="btn btn-primary px-10 shadow-md shadow-blue-500/20" disabled={loading || !formData.estudiante_id || Number(formData.monto) <= 0 || Number(formData.monto) > formData.monto_maximo_permitido}>
                                        <span className="material-symbols-outlined text-lg">{loading ? 'hourglass_empty' : 'check_circle'}</span>
                                        {loading ? 'Procesando...' : 'Confirmar y Registrar'}
                                    </button>
                                </div>
                            </form>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};
