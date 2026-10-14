import React, { useState, useEffect, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
    Building2, Search, Filter, MoreVertical, MapPin,
    CheckCircle, XCircle, Clock, Star, ShieldAlert, Trash2, Edit, Eye, Loader2,
    ChevronLeft, ChevronRight, Download, Plus, Sparkles, ExternalLink
} from 'lucide-react';

import ConfirmationModal from '../components/ConfirmationModal';
import adminService from '../../../services/adminService';
import { categoryService } from '../../../services/categoryService';
import toast from 'react-hot-toast';

const PropertyStatusBadge = ({ status }) => {
    const styles = {
        approved: 'bg-green-100 text-green-700 border-green-200 font-bold',
        pending: 'bg-amber-100 text-amber-700 border-amber-200 font-bold',
        rejected: 'bg-red-100 text-red-700 border-red-200 font-bold',
        suspended: 'bg-gray-100 text-gray-700 border-gray-200 font-bold',
        draft: 'bg-gray-100 text-gray-500 border-gray-200 font-bold',
    };

    const icons = {
        approved: <CheckCircle size={10} className="mr-1" />,
        pending: <Clock size={10} className="mr-1" />,
        rejected: <XCircle size={10} className="mr-1" />,
        suspended: <ShieldAlert size={10} className="mr-1" />,
        draft: <Clock size={10} className="mr-1" />,
    };

    return (
        <span className={`flex items-center w-fit px-2.5 py-0.5 rounded-full text-[10px] uppercase font-bold border ${styles[status] || styles.pending}`}>
            {icons[status] || icons.pending}
            {status}
        </span>
    );
};

const TIER_LABEL = { basic: 'Basic', premium: 'Premium', relationship_manager: 'RM', custom: 'Custom' };

// §11 — property-level subscription state, read straight off
// `property.promotion` (see models/Property.js). No fetch of its own: the
// admin Properties list already returns full property documents.
const SubscriptionBadge = ({ promotion }) => {
    if (!promotion?.subscriptionId) {
        return <span className="text-[10px] text-gray-300 font-bold uppercase">Free listing</span>;
    }
    if (promotion.isActive) {
        return (
            <div>
                <span className="flex items-center w-fit px-2.5 py-0.5 rounded-full text-[10px] uppercase font-bold border bg-emerald-100 text-emerald-700 border-emerald-200">
                    {TIER_LABEL[promotion.planTier] || promotion.planTier} · {promotion.mode}
                </span>
                <p className="text-[9px] text-gray-400 font-bold uppercase mt-1">
                    {promotion.paymentType} · till {promotion.expiryDate ? new Date(promotion.expiryDate).toLocaleDateString('en-IN') : '—'}
                </p>
            </div>
        );
    }
    return (
        <div>
            <span className="flex items-center w-fit px-2.5 py-0.5 rounded-full text-[10px] uppercase font-bold border bg-red-50 text-red-500 border-red-100">
                Expired — {TIER_LABEL[promotion.planTier] || promotion.planTier}
            </span>
            <p className="text-[9px] text-gray-400 font-bold uppercase mt-1">
                ended {promotion.expiryDate ? new Date(promotion.expiryDate).toLocaleDateString('en-IN') : '—'}
            </p>
        </div>
    );
};

const AdminProperties = () => {
    const location = useLocation();
    const navigate = useNavigate();
    const basePath = location.pathname.startsWith('/manager') ? '/manager' : '/admin';
    const [properties, setProperties] = useState([]);
    const [loading, setLoading] = useState(true);
    const [totalProperties, setTotalProperties] = useState(0);
    const [currentPage, setCurrentPage] = useState(1);
    const [totalPages, setTotalPages] = useState(0);
    const [limit] = useState(10);

    const [filters, setFilters] = useState({
        search: '',
        status: '',
        type: '',
        // §11 — Sale/Rental and subscription-state filters, property-level
        // (backed by Property.promotion, denormalised from the new
        // property-scoped Subscription system — see AdminPropertySubscriptions
        // for the subscription-centric view of the same data).
        mode: '',
        subscriptionStatus: '',
        planTier: '',
        paymentType: ''
    });

    const [dynamicCategories, setDynamicCategories] = useState([]);

    const [activeDropdown, setActiveDropdown] = useState(null);
    const [modalConfig, setModalConfig] = useState({ isOpen: false, title: '', message: '', type: 'danger', onConfirm: () => { } });

    useEffect(() => {
        const fetchCategories = async () => {
            try {
                const cats = await categoryService.getActiveCategories();
                setDynamicCategories(cats || []);
            } catch (err) {
                console.error("Failed to fetch categories:", err);
            }
        };
        fetchCategories();
    }, []);

    const fetchProperties = useCallback(async (page, currentFilters) => {
        // Same lookup as the admin axios client (adminStore.js). Checking only
        // `adminToken` here made the page return early and sit on the loading
        // skeleton forever for sessions stored under `adminAccessToken`.
        const token = localStorage.getItem('adminToken') || localStorage.getItem('adminAccessToken');
        if (!token) {
            setLoading(false);
            return;
        }

        try {
            setLoading(true);
            const params = {
                page,
                limit: 10,
                search: currentFilters.search || undefined,
                status: currentFilters.status || undefined,
                type: currentFilters.type || undefined,
                mode: currentFilters.mode || undefined,
                subscriptionStatus: currentFilters.subscriptionStatus || undefined,
                planTier: currentFilters.planTier || undefined,
                paymentType: currentFilters.paymentType || undefined
            };
            const data = await adminService.getHotels(params);
            if (data.success) {
                // Filter out Projects so they only appear under Projects Management
                const propertiesOnly = (data.hotels || []).filter(p => {
                    const creatorRole = String(p.partnerId?.role || p.userId?.role || p.userId?.userType || '').toLowerCase();
                    const catName = String(p.propertyCategory || p.dynamicCategory?.name || p.dynamicCategory?.displayName || '').toLowerCase();

                    const isProj = p.isProject === true || 
                                   p.listingType === 'project' || 
                                   creatorRole === 'builder' ||
                                   catName.includes('project') ||
                                   Boolean(p.builderProjectDetails) || 
                                   Boolean(p.dynamicData?.builderName) || 
                                   Boolean(p.dynamicData?.builderProjectDetails) || 
                                   (Array.isArray(p.dynamicData?.towers) && p.dynamicData.towers.length > 0);
                    return !isProj;
                });
                
                setProperties(propertiesOnly);
                setTotalProperties(data.total || propertiesOnly.length);
                setTotalPages(Math.ceil((data.total || propertiesOnly.length) / limit) || 1);
            } else {
                setProperties([]);
                setTotalProperties(0);
                setTotalPages(0);
            }
        } catch (error) {
            if (error.response?.status !== 401) {
                console.error('Error fetching properties:', error);
                toast.error('Failed to load properties');
            }
        } finally {
            setLoading(false);
        }
    }, [limit]);

    useEffect(() => {
        const timer = setTimeout(() => {
            fetchProperties(currentPage, filters);
        }, 300);
        return () => clearTimeout(timer);
    }, [currentPage, filters, fetchProperties]);

    const handleFilterChange = (key, value) => {
        setFilters(prev => ({ ...prev, [key]: value }));
        setCurrentPage(1);
    };

    const handleAction = (action, property) => {
        setActiveDropdown(null);
        if (action === 'approve' || action === 'reject') {
            const newStatus = action === 'approve' ? 'approved' : 'rejected';
            setModalConfig({
                isOpen: true,
                title: `${action.charAt(0).toUpperCase() + action.slice(1)} Property?`,
                message: `Are you sure you want to ${action} "${property.propertyName}"?`,
                type: action === 'approve' ? 'success' : 'warning',
                confirmText: action.charAt(0).toUpperCase() + action.slice(1),
                onConfirm: async () => {
                    try {
                        const res = await adminService.updateHotelStatus(property._id, newStatus);
                        if (res.success) {
                            toast.success(`Property ${action}ed successfully`);
                            fetchProperties(currentPage, filters);
                        }
                    } catch {
                        toast.error('Failed to update status');
                    }
                }
            });
        } else if (action === 'delete') {
            setModalConfig({
                isOpen: true,
                title: 'Delete Property?',
                message: `Are you sure you want to delete "${property.propertyName}"? This action cannot be undone and all data related to this property (including bookings) will be affected.`,
                type: 'danger',
                confirmText: 'Delete Property',
                onConfirm: async () => {
                    try {
                        const res = await adminService.deleteHotel(property._id);
                        if (res.success) {
                            toast.success('Property deleted successfully');
                            fetchProperties(currentPage, filters);
                        }
                    } catch {
                        toast.error('Failed to delete property');
                    }
                }
            });
        }
    };

    const handleExportCSV = () => {
        if (properties.length === 0) {
            toast.error('No data to export');
            return;
        }

        const headers = ['ID', 'Property Name', 'Type', 'Owner/Creator', 'Role', 'Status', 'City'];
        const csvContent = [
            headers.join(','),
            ...properties.map(h => {
                const creator = h.userId || h.partnerId;
                const role = h.userId ? (h.userId.role || 'owner') : 'partner';
                return [
                    h._id,
                    `"${h.propertyName}"`,
                    `"${h.propertyType}"`,
                    `"${creator?.name || ''}"`,
                    `"${role}"`,
                    h.status,
                    `"${h.address?.city || ''}"`
                ].join(',');
            })
        ].join('\n');

        const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
        const link = document.createElement('a');
        const url = URL.createObjectURL(blob);
        link.setAttribute('href', url);
        link.setAttribute('download', `properties-export-${new Date().toISOString().split('T')[0]}.csv`);
        link.style.visibility = 'hidden';
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        toast.success('CSV exported successfully');
    };

    return (
        <div className="space-y-6 relative" onClick={() => setActiveDropdown(null)}>
            <ConfirmationModal
                isOpen={modalConfig.isOpen}
                onClose={() => setModalConfig({ ...modalConfig, isOpen: false })}
                {...modalConfig}
            />

            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div>
                    <h2 className="text-2xl font-bold text-gray-900 uppercase tracking-tight">Property Management ({totalProperties})</h2>
                    <p className="text-gray-500 text-[10px] font-bold uppercase tracking-tight">Manage listings, approvals, and quality control.</p>
                </div>
                <div className="flex gap-2">
                    <button
                        onClick={handleExportCSV}
                        className="flex items-center gap-2 px-4 py-2 bg-white border border-gray-200 rounded-lg text-[10px] font-bold uppercase text-gray-700 hover:bg-gray-50 transition-colors shadow-sm"
                    >
                        <Download size={14} /> Export CSV
                    </button>
                    <Link
                        to={`${basePath}/properties/add`}
                        className="flex items-center gap-2 px-4 py-2 bg-black text-white rounded-lg text-[10px] font-bold uppercase hover:bg-gray-800 transition-colors shadow-lg shadow-black/10"
                    >
                        <Plus size={14} /> Add Property
                    </Link>
                </div>

            </div>

            <div className="bg-white p-4 border border-gray-200 rounded-2xl shadow-sm flex flex-col md:flex-row gap-4 items-center">
                <div className="relative flex-1">
                    <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                    <input
                        type="text"
                        placeholder="Search properties by name or city..."
                        value={filters.search}
                        onChange={(e) => handleFilterChange('search', e.target.value)}
                        className="w-full pl-9 pr-4 py-2 bg-gray-50 border border-transparent rounded-xl text-xs font-bold uppercase focus:bg-white focus:border-black outline-none transition-all tracking-tight"
                    />
                </div>
                <div className="flex gap-2 w-full md:w-auto">
                    <select
                        value={filters.status}
                        onChange={(e) => handleFilterChange('status', e.target.value)}
                        className="px-4 py-2 bg-gray-50 border border-transparent rounded-xl text-[10px] font-bold uppercase outline-none focus:bg-white focus:border-black transition-all"
                    >
                        <option value="">All Status</option>
                        <option value="pending">Pending</option>
                        <option value="approved">Approved</option>
                        <option value="rejected">Rejected</option>
                        <option value="suspended">Suspended</option>
                    </select>
                    <select
                        value={filters.type}
                        onChange={(e) => handleFilterChange('type', e.target.value)}
                        className="px-4 py-2 bg-gray-50 border border-transparent rounded-xl text-[10px] font-bold uppercase outline-none focus:bg-white focus:border-black transition-all"
                    >
                        <option value="">All Types</option>
                        <option value="hotel">Hotel</option>
                        <option value="villa">Villa</option>
                        <option value="hostel">Hostel</option>
                        <option value="pg">PG</option>
                        <option value="resort">Resort</option>
                        <option value="homestay">Homestay</option>
                        {dynamicCategories.map(cat => (
                            <option key={cat._id} value={cat._id}>{cat.displayName}</option>
                        ))}
                    </select>
                    <select
                        value={filters.mode}
                        onChange={(e) => handleFilterChange('mode', e.target.value)}
                        className="px-4 py-2 bg-gray-50 border border-transparent rounded-xl text-[10px] font-bold uppercase outline-none focus:bg-white focus:border-black transition-all"
                    >
                        <option value="">Sale & Rental</option>
                        <option value="sale">Sale</option>
                        <option value="rental">Rental</option>
                    </select>
                    <select
                        value={filters.subscriptionStatus}
                        onChange={(e) => handleFilterChange('subscriptionStatus', e.target.value)}
                        className="px-4 py-2 bg-gray-50 border border-transparent rounded-xl text-[10px] font-bold uppercase outline-none focus:bg-white focus:border-black transition-all"
                    >
                        <option value="">Any Subscription</option>
                        <option value="subscribed">Subscribed</option>
                        <option value="expired">Expired</option>
                        <option value="none">Never Subscribed</option>
                    </select>
                    {filters.subscriptionStatus === 'subscribed' && (
                        <>
                            <select
                                value={filters.planTier}
                                onChange={(e) => handleFilterChange('planTier', e.target.value)}
                                className="px-4 py-2 bg-gray-50 border border-transparent rounded-xl text-[10px] font-bold uppercase outline-none focus:bg-white focus:border-black transition-all"
                            >
                                <option value="">All Tiers</option>
                                <option value="basic">Basic</option>
                                <option value="premium">Premium</option>
                                <option value="relationship_manager">Relationship Manager</option>
                            </select>
                            <select
                                value={filters.paymentType}
                                onChange={(e) => handleFilterChange('paymentType', e.target.value)}
                                className="px-4 py-2 bg-gray-50 border border-transparent rounded-xl text-[10px] font-bold uppercase outline-none focus:bg-white focus:border-black transition-all"
                            >
                                <option value="">Online & Offline</option>
                                <option value="online">Online</option>
                                <option value="offline">Offline</option>
                            </select>
                        </>
                    )}
                </div>
            </div>

            <div className="bg-white border border-gray-200 rounded-2xl shadow-sm overflow-hidden min-h-[400px]">
                <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                        <thead>
                            <tr className="bg-gray-50 border-b border-gray-100 text-[10px] uppercase tracking-wider text-gray-500 font-bold">
                                <th className="p-4">Property Name</th>
                                <th className="p-4">Type</th>
                                <th className="p-4">Owner</th>
                                <th className="p-4">Status</th>
                                <th className="p-4">Subscription</th>
                                <th className="p-4 text-center">Actions</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-100 uppercase tracking-tight font-bold">
                            {loading ? (
                                [1, 2, 3, 4, 5].map(i => (
                                    <tr key={i} className="animate-pulse">
                                        <td colSpan="6" className="p-4"><div className="h-10 bg-gray-50 rounded-lg"></div></td>
                                    </tr>
                                ))
                            ) : (
                                <AnimatePresence>
                                    {properties.length > 0 ? (
                                        properties.map((property, index) => (
                                            <motion.tr
                                                key={property._id}
                                                initial={{ opacity: 0, y: 10 }}
                                                animate={{ opacity: 1, y: 0 }}
                                                exit={{ opacity: 0, scale: 0.9 }}
                                                transition={{ delay: index * 0.05 }}
                                                className="hover:bg-gray-50/50 transition-colors group relative"
                                            >
                                                 <td className="p-4">
                                                    <Link to={`${basePath}/properties/${property._id}`} className="flex items-center gap-3">
                                                        <div className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 border shadow-sm ${
                                                            property.isAddedByAdmin
                                                                ? 'bg-purple-700 border-purple-500 text-white'
                                                                : 'bg-black border-white text-white'
                                                        }`}>
                                                            {property.isAddedByAdmin ? <Sparkles size={16} /> : <Building2 size={18} />}
                                                        </div>
                                                        <div>
                                                            <div className="flex items-center gap-2 flex-wrap">
                                                                <p className="text-sm font-bold text-gray-900 uppercase tracking-tight">{property.propertyName || 'Untitled'}</p>
                                                                {/* Handpicked tag removed as it is strictly for Projects now */}
                                                                {property.avgRating > 0 && (
                                                                    <span className="flex items-center bg-yellow-50 text-yellow-700 px-1.5 py-0.5 rounded text-[9px] font-black border border-yellow-100">
                                                                        <Star size={8} className="fill-yellow-500 text-yellow-500 mr-0.5" />
                                                                        {property.avgRating?.toFixed(1)}
                                                                    </span>
                                                                )}
                                                            </div>
                                                            <div className="flex items-center text-[10px] text-gray-400 font-bold mt-0.5 uppercase tracking-tighter">
                                                                <MapPin size={10} className="mr-1" />
                                                                {property.address?.city || 'No Address'}, {property.address?.state || ''}
                                                            </div>
                                                        </div>
                                                    </Link>
                                                </td>
                                                <td className="p-4">
                                                    <p className="text-[10px] text-gray-700 font-bold uppercase">
                                                        {property.dynamicCategory?.displayName || property.propertyType || 'N/A'}
                                                    </p>
                                                </td>
                                                 <td className="p-4">
                                                     {(() => {
                                                         const creator = property.userId || property.partnerId;
                                                         const rawRole = (creator?.role || creator?.userType || '').toLowerCase();
                                                         let creatorType = 'Owner';
                                                         if (rawRole === 'broker') creatorType = 'Broker';
                                                         else if (rawRole === 'builder') creatorType = 'Builder';
                                                         else if (rawRole === 'user' || rawRole === 'owner') creatorType = 'Owner';
                                                         
                                                         return (
                                                             <>
                                                                 <p className="text-[10px] text-gray-700 font-bold uppercase mb-0.5">{creator?.name || creator?.companyName || 'Unknown Creator'}</p>
                                                                 <p className="text-[10px] text-gray-500 font-medium normal-case tracking-tight">{creator?.email || 'No Email'}</p>
                                                                 <p className="text-[9px] text-gray-400 font-bold uppercase mt-0.5">Role: {creatorType}</p>
                                                             </>
                                                         );
                                                     })()}
                                                 </td>
                                                <td className="p-4">
                                                    <PropertyStatusBadge status={property.status} />
                                                </td>
                                                <td className="p-4">
                                                    <SubscriptionBadge promotion={property.promotion} />
                                                </td>
                                                <td className="p-4 text-center relative">
                                                    <button
                                                        onClick={(e) => { e.stopPropagation(); setActiveDropdown(activeDropdown === property._id ? null : property._id); }}
                                                        className="p-2 hover:bg-gray-100 rounded-full text-gray-400 hover:text-black transition-colors"
                                                    >
                                                        <MoreVertical size={16} />
                                                    </button>

                                                    {activeDropdown === property._id && (
                                                        <div className="absolute right-8 top-8 w-40 bg-white border border-gray-200 rounded-lg shadow-xl z-20 py-1 text-left">
                                                            <Link to={`${basePath}/properties/${property._id}`} className="flex items-center gap-2 px-4 py-2 hover:bg-gray-50 text-[10px] font-bold uppercase text-gray-700">
                                                                <Eye size={14} /> View Details
                                                            </Link>
                                                            <a
                                                                href={`/property/${property.slug || property._id}`}
                                                                target="_blank"
                                                                rel="noopener noreferrer"
                                                                className="flex items-center gap-2 px-4 py-2 hover:bg-purple-50 text-[10px] font-bold uppercase text-purple-700"
                                                            >
                                                                <ExternalLink size={14} /> Preview
                                                            </a>
                                                            <button onClick={() => navigate(`${basePath}/properties/add`, { state: { existingProperty: property } })} className="w-full flex items-center gap-2 px-4 py-2 hover:bg-gray-50 text-[10px] font-bold uppercase text-gray-700">
                                                                <Edit size={14} /> Edit Property
                                                            </button>
                                                            {property.status === 'pending' && (
                                                                <>
                                                                    <button onClick={() => handleAction('approve', property)} className="w-full flex items-center gap-2 px-4 py-2 hover:bg-green-50 text-[10px] font-bold uppercase text-green-700">
                                                                        <CheckCircle size={14} /> Approve
                                                                    </button>
                                                                    <button onClick={() => handleAction('reject', property)} className="w-full flex items-center gap-2 px-4 py-2 hover:bg-red-50 text-[10px] font-bold uppercase text-red-700">
                                                                        <XCircle size={14} /> Reject
                                                                    </button>
                                                                </>
                                                            )}
                                                            <div className="h-px bg-gray-100 my-1"></div>
                                                            <button onClick={() => handleAction('delete', property)} className="w-full flex items-center gap-2 px-4 py-2 hover:bg-red-50 text-[10px] font-bold uppercase text-red-700">
                                                                <Trash2 size={14} /> Delete Property
                                                            </button>
                                                        </div>
                                                    )}
                                                </td>
                                            </motion.tr>
                                        ))
                                    ) : (
                                        <tr>
                                            <td colSpan="6" className="p-8 text-center text-gray-500">
                                                <div className="flex flex-col items-center gap-2">
                                                    <Building2 size={32} className="text-gray-300" />
                                                    <p className="text-xs font-bold uppercase">No properties found</p>
                                                </div>
                                            </td>
                                        </tr>
                                    )}
                                </AnimatePresence>
                            )}
                        </tbody>
                    </table>
                </div>

                {/* Pagination */}
                {totalPages > 1 && (
                    <div className="p-4 border-t border-gray-100 flex items-center justify-between">
                        <p className="text-[10px] font-bold text-gray-500 uppercase">
                            Page {currentPage} of {totalPages}
                        </p>
                        <div className="flex gap-2">
                            <button
                                onClick={() => setCurrentPage(prev => Math.max(prev - 1, 1))}
                                disabled={currentPage === 1}
                                className="p-2 border border-gray-200 rounded-lg hover:bg-gray-50 disabled:opacity-50 disabled:cursor-not-allowed"
                            >
                                <ChevronLeft size={16} />
                            </button>
                            <button
                                onClick={() => setCurrentPage(prev => Math.min(prev + 1, totalPages))}
                                disabled={currentPage === totalPages}
                                className="p-2 border border-gray-200 rounded-lg hover:bg-gray-50 disabled:opacity-50 disabled:cursor-not-allowed"
                            >
                                <ChevronRight size={16} />
                            </button>
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
};

export default AdminProperties;
