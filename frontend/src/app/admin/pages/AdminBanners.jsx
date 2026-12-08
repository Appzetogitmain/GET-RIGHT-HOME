import React, { useState, useEffect, useMemo, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
    Plus, Edit2, Trash2, Save, X, MoveUp, MoveDown,
    Image as ImageIcon, Link as LinkIcon, Hash, Check, AlertCircle, Loader2, Search, ChevronDown
} from 'lucide-react';
import axios from 'axios';
import toast from 'react-hot-toast';
import BannerArt from '../../../components/user/BannerArt';
import { BANNER_SIZES } from '../../../components/user/bannerSizes';
import BannerCropper from '../components/BannerCropper';

const API_URL = import.meta.env.VITE_API_BASE_URL || 'http://localhost:5000/api';

const EMPTY_FORM = {
    title: '',
    link: '',
    order: 0,
    type: 'home',
    imageUrl: '',
    imagePublicId: '',
    mobileImageUrl: '',
    mobileImagePublicId: '',
    linkedItemType: '',
    linkedItem: ''
};

// Dashed guides over a preview: the middle part every screen shows (desktop
// only), and the strip at the bottom the search bar covers. The difference
// blend keeps the white lines visible on light and dark images alike.
const BannerGuides = ({ size }) => {
    const sideInset = size.safeWidth ? ((size.width - size.safeWidth) / 2 / size.width) * 100 : null;
    return (
        <div className="pointer-events-none absolute inset-0 mix-blend-difference">
            {sideInset !== null && (
                <div className="absolute inset-y-0 border-x-2 border-dashed border-white" style={{ left: `${sideInset}%`, right: `${sideInset}%` }} />
            )}
            <div className="absolute inset-x-0 border-t-2 border-dashed border-white" style={{ bottom: `${(size.keepClearBottom / size.height) * 100}%` }} />
        </div>
    );
};

// One image slot of the banner form. The preview box has the image's full
// shape and draws it the way the home page does, with guides for what smaller
// screens trim and what the search bar covers. The line under it says
// whether the image is the right shape; Adjust crops it to that shape.
const BannerImageField = ({ title, required = false, size, note, imageUrl, uploading, onFileChange, onAdjust, onRemove, boxClassName = '' }) => {
    // Pixel size of the image, read from the image file itself.
    const [probe, setProbe] = useState(null);
    useEffect(() => {
        if (!imageUrl) return undefined;
        let cancelled = false;
        const img = new Image();
        img.onload = () => {
            if (!cancelled) setProbe({ url: imageUrl, width: img.naturalWidth, height: img.naturalHeight });
        };
        img.src = imageUrl;
        return () => { cancelled = true; };
    }, [imageUrl]);
    const pixels = probe && probe.url === imageUrl ? probe : null;

    const targetRatio = size.width / size.height;
    const ratio = pixels ? pixels.width / pixels.height : null;
    const rightShape = ratio !== null && Math.abs(ratio - targetRatio) / targetRatio <= 0.02;

    return (
        <div className="space-y-3">
            <div className="ml-1">
                <label className="text-sm font-black text-gray-700 uppercase tracking-wider">
                    {title} {required && <span className="text-red-500">*</span>}
                </label>
                <p className="text-xs text-gray-500 mt-1">
                    Make it <span className="font-bold text-gray-700">{size.width} × {size.height} px</span>. {note}
                </p>
            </div>
            <div
                className={`relative rounded-3xl border-2 border-dashed overflow-hidden bg-gray-50/50 transition-all ${imageUrl ? 'border-transparent shadow-md' : 'border-gray-200 hover:border-black/20'} ${boxClassName}`}
                style={{ aspectRatio: ratio && imageUrl ? ratio : `${size.width} / ${size.height}` }}
            >
                {uploading ? (
                    <div className="absolute inset-0 flex flex-col items-center justify-center gap-3">
                        <Loader2 className="w-10 h-10 animate-spin text-black" />
                        <span className="text-sm font-bold text-gray-500 uppercase tracking-wider">Uploading...</span>
                    </div>
                ) : imageUrl ? (
                    <>
                        <BannerArt src={imageUrl} alt="Preview" />
                        {/* Guides only mean something when the image has the banner's shape */}
                        {rightShape && <BannerGuides size={size} />}
                    </>
                ) : (
                    <label className="group absolute inset-0 flex flex-col items-center justify-center cursor-pointer p-4 text-center">
                        <div className="w-12 h-12 bg-white shadow-sm border border-gray-100 rounded-full flex items-center justify-center text-gray-400 mb-3 group-hover:scale-110 group-hover:text-black transition-all">
                            <Plus size={24} />
                        </div>
                        <span className="text-sm font-bold text-gray-500 uppercase tracking-wider">Upload image</span>
                        <span className="text-xs text-gray-400 mt-1">{size.width} × {size.height} px (Max 2MB)</span>
                        <input type="file" className="hidden" accept="image/*" onChange={onFileChange} />
                    </label>
                )}
            </div>
            {imageUrl && !uploading && (
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2 ml-1">
                    {pixels && (
                        <p className={`text-xs font-semibold flex items-center gap-1.5 ${rightShape ? 'text-green-600' : 'text-amber-600'}`}>
                            {rightShape ? <Check size={14} className="shrink-0" /> : <AlertCircle size={14} className="shrink-0" />}
                            <span>
                                {pixels.width} × {pixels.height} px:{' '}
                                {rightShape
                                    ? 'right shape, fills the banner on every screen.'
                                    : ratio > targetRatio
                                        ? `wider than ${size.width} × ${size.height}, so more of its left and right edges gets trimmed.`
                                        : `taller than ${size.width} × ${size.height}, so on the home page its top and bottom get trimmed.`}
                                {!rightShape && ' Use Adjust to crop it to fit.'}
                            </span>
                        </p>
                    )}
                    {/* A correctly sized image needs nothing: it already fits.
                        Adjust only shows for an image of the wrong shape. */}
                    {onAdjust && pixels && !rightShape && (
                        <button
                            type="button"
                            onClick={onAdjust}
                            className="text-xs font-black text-white bg-orange-500 hover:bg-orange-600 px-3 py-1.5 rounded-lg shadow-sm"
                        >
                            Adjust to fit
                        </button>
                    )}
                    <label className="text-xs font-bold text-gray-700 underline cursor-pointer hover:text-black">
                        Change image
                        <input type="file" className="hidden" accept="image/*" onChange={onFileChange} />
                    </label>
                    {onRemove && (
                        <button type="button" onClick={onRemove} className="text-xs font-bold text-red-500 underline hover:text-red-600">
                            Remove
                        </button>
                    )}
                </div>
            )}
        </div>
    );
};

const AdminBanners = () => {
    const [banners, setBanners] = useState([]);
    const [loading, setLoading] = useState(true);
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [editingBanner, setEditingBanner] = useState(null);
    const [formData, setFormData] = useState(EMPTY_FORM);
    const [properties, setProperties] = useState([]);
    // Per image slot: the desktop and mobile images upload separately.
    const [uploading, setUploading] = useState({ desktop: false, mobile: false });
    // Which image slot the Adjust cropper is open for ('desktop', 'mobile' or null).
    const [cropSlot, setCropSlot] = useState(null);

    // Search and Filter State
    const [searchTerm, setSearchTerm] = useState('');
    const [filterType, setFilterType] = useState('all');
    const [isDropdownOpen, setIsDropdownOpen] = useState(false);
    const dropdownRef = useRef(null);

    // Filter properties based on search and type
    const filteredProperties = useMemo(() => {
        return properties.filter(p => {
            const matchesSearch = (p.propertyName || '').toLowerCase().includes(searchTerm.toLowerCase());
            
            // Check if it's a project (case insensitive across multiple fields)
            const isProject = 
                (p.propertyType || '').toLowerCase() === 'project' || 
                (p.transactionType || '').toLowerCase() === 'project' ||
                (p.propertyCategory || '').toLowerCase() === 'project';
            
            // TEMP: Hide projects from banner linking for now
            if (isProject) return false;
            
            // if (filterType === 'project') return matchesSearch && isProject;
            // if (filterType === 'property') return matchesSearch && !isProject;
            return matchesSearch;
        });
    }, [properties, searchTerm, filterType]);

    // Handle outside click for dropdown
    useEffect(() => {
        const handleClickOutside = (event) => {
            if (dropdownRef.current && !dropdownRef.current.contains(event.target)) {
                setIsDropdownOpen(false);
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, []);

    useEffect(() => {
        fetchBanners();
        fetchProperties();
    }, []);

    const fetchProperties = async () => {
        try {
            const token = localStorage.getItem('adminToken');
            const response = await axios.get(`${API_URL}/banners/properties`, {
                headers: { Authorization: `Bearer ${token}` }
            });
            setProperties(response.data);
        } catch (error) {
            console.error('Failed to fetch properties for banners', error);
        }
    };

    const fetchBanners = async () => {
        try {
            setLoading(true);
            const token = localStorage.getItem('adminToken');
            const response = await axios.get(`${API_URL}/banners/admin`, {
                headers: { Authorization: `Bearer ${token}` }
            });
            setBanners(response.data);
        } catch (error) {
            toast.error('Failed to fetch banners');
        } finally {
            setLoading(false);
        }
    };

    // slot: 'desktop' or 'mobile', the banner image the picked file is for.
    const handleImageUpload = (slot) => (e) => {
        const file = e.target.files[0];
        e.target.value = ''; // so picking the same file again still uploads it
        if (file) uploadImage(slot, file);
    };

    // The cropped image from "Adjust" replaces the slot's image.
    const handleCropApply = (blob) => {
        const slot = cropSlot;
        const { width, height } = BANNER_SIZES[slot];
        setCropSlot(null);
        uploadImage(slot, new File([blob], `banner-${slot}-${width}x${height}.jpg`, { type: 'image/jpeg' }));
    };

    const uploadImage = async (slot, file) => {
        const uploadData = new FormData();
        uploadData.append('image', file);

        try {
            setUploading((prev) => ({ ...prev, [slot]: true }));
            const token = localStorage.getItem('adminToken');
            const response = await axios.post(`${API_URL}/banners/upload`, uploadData, {
                headers: {
                    'Content-Type': 'multipart/form-data',
                    Authorization: `Bearer ${token}`
                }
            });

            if (response.data.success) {
                const fields = slot === 'mobile'
                    ? { mobileImageUrl: response.data.url, mobileImagePublicId: response.data.publicId }
                    : { imageUrl: response.data.url, imagePublicId: response.data.publicId };
                // Functional update: the other slot may have finished uploading
                // meanwhile, and spreading a stale formData would undo it.
                setFormData((prev) => ({ ...prev, ...fields }));
                toast.success('Image uploaded successfully');
            }

        } catch (error) {
            toast.error('Image upload failed');
        } finally {
            setUploading((prev) => ({ ...prev, [slot]: false }));
        }
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        if (!formData.imageUrl) {
            return toast.error('Please upload the desktop banner image');
        }

        try {
            const payload = {
                ...formData,
                linkedItem: formData.linkedItem ? formData.linkedItem : null,
                linkedItemType: formData.linkedItem && formData.linkedItemType ? formData.linkedItemType : null,
                link: formData.link ? formData.link.trim() : ''
            };

            const token = localStorage.getItem('adminToken');
            if (editingBanner) {
                await axios.put(`${API_URL}/banners/${editingBanner._id}`, payload, {
                    headers: { Authorization: `Bearer ${token}` }
                });
                toast.success('Banner updated');
            } else {
                await axios.post(`${API_URL}/banners`, payload, {
                    headers: { Authorization: `Bearer ${token}` }
                });
                toast.success('Banner created');
            }
            setIsModalOpen(false);
            setEditingBanner(null);
            setFormData(EMPTY_FORM);
            fetchBanners();
        } catch (error) {
            toast.error(error.response?.data?.message || 'Action failed');
        }
    };

    const handleDelete = async (id) => {
        if (!window.confirm('Are you sure you want to delete this banner?')) return;

        try {
            const token = localStorage.getItem('adminToken');
            await axios.delete(`${API_URL}/banners/${id}`, {
                headers: { Authorization: `Bearer ${token}` }
            });
            toast.success('Banner deleted');
            fetchBanners();
        } catch (error) {
            toast.error('Delete failed');
        }
    };

    const handleToggleStatus = async (banner) => {
        try {
            const token = localStorage.getItem('adminToken');
            await axios.put(`${API_URL}/banners/${banner._id}`, { isActive: !banner.isActive }, {
                headers: { Authorization: `Bearer ${token}` }
            });
            fetchBanners();
            toast.success(`Banner ${!banner.isActive ? 'activated' : 'deactivated'}`);
        } catch (error) {
            toast.error('Update failed');
        }
    };

    const openEditModal = (banner) => {
        setEditingBanner(banner);
        const linkedItemData = banner.linkedItem;
        setFormData({
            title: banner.title || '',
            link: banner.link,
            order: banner.order,
            type: banner.type,
            imageUrl: banner.imageUrl,
            imagePublicId: banner.imagePublicId,
            mobileImageUrl: banner.mobileImageUrl || '',
            mobileImagePublicId: banner.mobileImagePublicId || '',
            linkedItemType: banner.linkedItemType || '',
            linkedItem: banner.linkedItem?._id || banner.linkedItem || ''
        });
        if (linkedItemData && linkedItemData.propertyName) {
            setSearchTerm(linkedItemData.propertyName);
        } else {
            setSearchTerm('');
        }
        setIsModalOpen(true);
    };

    const renderForm = () => (
        <div className="bg-white rounded-3xl shadow-sm border border-gray-100 p-6 md:p-10 max-w-4xl mx-auto mt-4">
            <div className="flex items-center justify-between mb-10 pb-6 border-b border-gray-100">
                <div>
                    <h2 className="text-3xl font-black text-gray-900 tracking-tight">
                        {editingBanner ? 'Edit Banner' : 'Create New Banner'}
                    </h2>
                    <p className="text-gray-500 mt-2">Fill in the details below to configure your banner.</p>
                </div>
                <button
                    onClick={() => setIsModalOpen(false)}
                    className="flex items-center gap-2 bg-gray-100 hover:bg-gray-200 text-gray-700 px-5 py-2.5 rounded-xl font-bold transition-colors"
                >
                    <X size={20} /> Cancel
                </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-8">
                {/* Banner images, one per screen size, each previewed at the
                    exact shape the home page shows it in (see bannerSizes.js). */}
                <div className="space-y-8">
                    <BannerImageField
                        title="Desktop banner"
                        required
                        size={BANNER_SIZES.desktop}
                        note={`Shown on laptops, monitors and tablets at full width. Smaller screens trim the left and right edges, so keep the logo, text and buttons in the middle ${BANNER_SIZES.desktop.safeWidth}px and above the bottom ${BANNER_SIZES.desktop.keepClearBottom}px (dashed lines on the preview).`}
                        imageUrl={formData.imageUrl}
                        uploading={uploading.desktop}
                        onFileChange={handleImageUpload('desktop')}
                        onAdjust={() => setCropSlot('desktop')}
                        boxClassName="max-w-2xl"
                    />
                    <BannerImageField
                        title="Mobile banner (optional)"
                        size={BANNER_SIZES.mobile}
                        note={`Shown on phones; without it, phones show the middle of the desktop image. Keep text and buttons above the bottom ${BANNER_SIZES.mobile.keepClearBottom}px, where the search bar covers it.`}
                        imageUrl={formData.mobileImageUrl}
                        uploading={uploading.mobile}
                        onFileChange={handleImageUpload('mobile')}
                        onAdjust={() => setCropSlot('mobile')}
                        onRemove={() => setFormData((prev) => ({ ...prev, mobileImageUrl: '', mobileImagePublicId: '' }))}
                        boxClassName="max-w-xs"
                    />
                </div>

                {cropSlot && (
                    <BannerCropper
                        src={cropSlot === 'mobile' ? formData.mobileImageUrl : formData.imageUrl}
                        size={BANNER_SIZES[cropSlot]}
                        title={cropSlot === 'mobile' ? 'Adjust mobile banner' : 'Adjust desktop banner'}
                        overlay={<BannerGuides size={BANNER_SIZES[cropSlot]} />}
                        onCancel={() => setCropSlot(null)}
                        onApply={handleCropApply}
                    />
                )}

                <div className="grid grid-cols-1 md:grid-cols-2 gap-6 bg-gray-50/50 p-6 rounded-3xl border border-gray-100">
                    <div className="space-y-3">
                        <label className="text-sm font-black text-gray-700 uppercase tracking-wider ml-1">Title (Optional)</label>
                        <div className="relative">
                            <ImageIcon className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-400" size={20} />
                            <input
                                type="text"
                                value={formData.title}
                                onChange={(e) => setFormData({ ...formData, title: e.target.value })}
                                placeholder="E.g., Diwali Special Offer"
                                className="w-full pl-12 pr-4 py-4 bg-white border border-gray-200 rounded-2xl text-base font-medium focus:border-black focus:ring-4 focus:ring-black/5 outline-none transition-all shadow-sm"
                            />
                        </div>
                    </div>
                    <div className="space-y-3">
                        <label className="text-sm font-black text-gray-700 uppercase tracking-wider ml-1">Display Order <span className="text-red-500">*</span></label>
                        <div className="relative">
                            <Hash className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-400" size={20} />
                            <input
                                type="number"
                                required
                                min="0"
                                value={formData.order}
                                onChange={(e) => setFormData({ ...formData, order: parseInt(e.target.value) || 0 })}
                                placeholder="1, 2, 3..."
                                className="w-full pl-12 pr-4 py-4 bg-white border border-gray-200 rounded-2xl text-base font-medium focus:border-black focus:ring-4 focus:ring-black/5 outline-none transition-all shadow-sm"
                            />
                        </div>
                    </div>
                </div>

                <div className="bg-gray-50/50 p-6 rounded-3xl border border-gray-100 space-y-6">
                    <div className="flex items-center gap-2 mb-2">
                        <LinkIcon className="text-blue-500" size={24} />
                        <h3 className="text-lg font-black text-gray-900">Banner Navigation / Routing</h3>
                    </div>
                    <p className="text-sm text-gray-500 -mt-4">Where should users go when they click this banner?</p>

                    <div className="space-y-3">
                        <div className="flex items-center justify-between">
                            <label className="text-sm font-black text-gray-700 uppercase tracking-wider ml-1">Link to Property</label>
                            {/* TEMP: Hide filters until projects are separated */}
                            {/* <div className="flex gap-2 bg-white p-1 rounded-xl border border-gray-200 shadow-sm">
                                <button type="button" onClick={() => setFilterType('all')} className={`px-4 py-1.5 rounded-lg text-xs font-bold transition-all ${filterType === 'all' ? 'bg-black text-white shadow-md' : 'text-gray-500 hover:bg-gray-50'}`}>All</button>
                                <button type="button" onClick={() => setFilterType('property')} className={`px-4 py-1.5 rounded-lg text-xs font-bold transition-all ${filterType === 'property' ? 'bg-black text-white shadow-md' : 'text-gray-500 hover:bg-gray-50'}`}>Properties</button>
                                <button type="button" onClick={() => setFilterType('project')} className={`px-4 py-1.5 rounded-lg text-xs font-bold transition-all ${filterType === 'project' ? 'bg-black text-white shadow-md' : 'text-gray-500 hover:bg-gray-50'}`}>Projects</button>
                            </div> */}
                        </div>
                        
                        <div className="relative" ref={dropdownRef}>
                            <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-400" size={20} />
                            <input
                                type="text"
                                value={searchTerm}
                                onChange={(e) => {
                                    setSearchTerm(e.target.value);
                                    setIsDropdownOpen(true);
                                    if (e.target.value === '') {
                                        setFormData({ ...formData, linkedItem: '', linkedItemType: '' });
                                    }
                                }}
                                onFocus={() => setIsDropdownOpen(true)}
                                placeholder="Search & select a property..."
                                className="w-full pl-12 pr-10 py-4 bg-white border border-gray-200 rounded-2xl text-base font-medium focus:border-black focus:ring-4 focus:ring-black/5 outline-none transition-all shadow-sm cursor-text"
                            />
                            <ChevronDown className="absolute right-4 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" size={20} />
                            
                            {isDropdownOpen && (
                                <div className="absolute z-50 w-full mt-2 bg-white rounded-2xl shadow-2xl border border-gray-100 max-h-72 overflow-y-auto overflow-x-hidden">
                                    {filteredProperties.length === 0 ? (
                                        <div className="p-6 text-center text-sm font-medium text-gray-400">No matching properties found.</div>
                                    ) : (
                                        <ul className="py-2">
                                            {filteredProperties.map(p => {
                                                const isProj = (p.propertyType || '').toLowerCase() === 'project' || (p.transactionType || '').toLowerCase() === 'project' || (p.propertyCategory || '').toLowerCase() === 'project';
                                                const isSelected = formData.linkedItem === p._id;
                                                return (
                                                    <li
                                                        key={p._id}
                                                        onClick={() => {
                                                            setSearchTerm(p.propertyName);
                                                            setFormData({ ...formData, linkedItem: p._id, linkedItemType: 'Property' });
                                                            setIsDropdownOpen(false);
                                                        }}
                                                        className={`px-5 py-3.5 cursor-pointer transition-colors text-sm flex items-center justify-between border-b border-gray-50 last:border-0 ${isSelected ? 'bg-gray-50/80 font-black text-black' : 'hover:bg-gray-50 text-gray-600 font-medium'}`}
                                                    >
                                                        <span className="truncate">{p.propertyName}</span>
                                                        <div className="flex items-center gap-2 shrink-0">
                                                            {p.isLive ? (
                                                                <span className="w-2 h-2 rounded-full bg-green-500 shadow-[0_0_8px_rgba(34,197,94,0.5)]"></span>
                                                            ) : (
                                                                <span className="w-2 h-2 rounded-full bg-gray-300"></span>
                                                            )}
                                                            <span className={`text-[10px] px-2.5 py-1 rounded-full uppercase font-bold tracking-wider ${isProj ? 'bg-blue-100 text-blue-700' : 'bg-emerald-100 text-emerald-700'}`}>
                                                                {isProj ? 'Project' : 'Property'}
                                                            </span>
                                                        </div>
                                                    </li>
                                                );
                                            })}
                                        </ul>
                                    )}
                                </div>
                            )}
                        </div>
                        
                        {formData.linkedItem && (
                            <div className="flex flex-col sm:flex-row sm:items-center justify-between bg-blue-50 p-4 rounded-2xl border border-blue-100 gap-3">
                                <p className="text-sm text-blue-700 font-bold flex items-center gap-2">
                                    <Check className="bg-blue-200 text-blue-700 rounded-full p-0.5" size={18} />
                                    Property linked successfully! External links below will be ignored.
                                </p>
                                <button 
                                    type="button" 
                                    onClick={() => {
                                        setSearchTerm('');
                                        setFormData({ ...formData, linkedItem: '', linkedItemType: '' });
                                    }}
                                    className="text-xs font-black bg-white border border-red-200 text-red-500 hover:bg-red-50 hover:text-red-600 px-4 py-2 rounded-lg transition-colors"
                                >
                                    Remove Link
                                </button>
                            </div>
                        )}
                    </div>

                    <div className="relative py-4">
                        <div className="absolute inset-0 flex items-center" aria-hidden="true">
                            <div className="w-full border-t border-gray-200"></div>
                        </div>
                        <div className="relative flex justify-center">
                            <span className="bg-gray-50 px-4 text-xs font-black text-gray-400 uppercase tracking-widest">OR</span>
                        </div>
                    </div>

                    <div className="space-y-3">
                        <label className="text-sm font-black text-gray-700 uppercase tracking-wider ml-1">Redirect to Custom Link</label>
                        <div className="relative">
                            <LinkIcon className={`absolute left-4 top-1/2 -translate-y-1/2 ${formData.linkedItem ? 'text-gray-300' : 'text-gray-400'}`} size={20} />
                            <input
                                type="text"
                                value={formData.link}
                                disabled={!!formData.linkedItem}
                                onChange={(e) => setFormData({ ...formData, link: e.target.value })}
                                placeholder="E.g., /offers, /contact, https://..."
                                className={`w-full pl-12 pr-4 py-4 rounded-2xl text-base font-medium outline-none transition-all shadow-sm border ${
                                    formData.linkedItem 
                                    ? 'bg-gray-100 border-gray-200 text-gray-400 cursor-not-allowed' 
                                    : 'bg-white border-gray-200 focus:border-black focus:ring-4 focus:ring-black/5'
                                }`}
                            />
                        </div>
                    </div>
                </div>

                <div className="flex items-center gap-4 pt-6 border-t border-gray-100">
                    <button
                        type="button"
                        onClick={() => setIsModalOpen(false)}
                        className="flex-1 py-4 px-6 rounded-2xl font-bold text-gray-600 bg-gray-100 hover:bg-gray-200 transition-colors"
                    >
                        Discard Changes
                    </button>
                    <button
                        type="submit"
                        disabled={uploading.desktop || uploading.mobile}
                        className="flex-[2] bg-black text-white py-4 px-6 rounded-2xl font-black shadow-xl shadow-black/20 hover:bg-gray-900 transition-all active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-3 text-lg"
                    >
                        <Save size={22} />
                        {editingBanner ? 'Update Banner & Save' : 'Publish Banner'}
                    </button>
                </div>
            </form>
        </div>
    );

    if (isModalOpen) return renderForm();

    return (
        <div className="space-y-8">
            {/* Header section */}
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div>
                    <h1 className="text-3xl font-black text-gray-900 tracking-tight">Banner Management</h1>
                    <p className="text-gray-500 mt-1">Manage dynamic banners for home and offer pages.</p>
                </div>
                <button
                    onClick={() => {
                        setEditingBanner(null);
                        setFormData(EMPTY_FORM);
                        setSearchTerm('');
                        setIsModalOpen(true);
                    }}
                    className="flex items-center gap-2 bg-black text-white px-6 py-3 rounded-xl font-bold shadow-lg shadow-black/10 hover:bg-gray-900 transition-all active:scale-95"
                >
                    <Plus size={20} />
                    Add New Banner
                </button>
            </div>

            {/* Banners List */}
            <div className="bg-white rounded-3xl shadow-sm border border-gray-100 overflow-hidden">
                <div className="overflow-x-auto">
                    <table className="w-full text-left">
                        <thead>
                            <tr className="bg-gray-50/50 border-b border-gray-100">
                                <th className="px-6 py-4 text-xs font-bold text-gray-400 uppercase tracking-wider">Preview</th>
                                <th className="px-6 py-4 text-xs font-bold text-gray-400 uppercase tracking-wider">Details</th>
                                <th className="px-6 py-4 text-xs font-bold text-gray-400 uppercase tracking-wider text-center">Order</th>
                                <th className="px-6 py-4 text-xs font-bold text-gray-400 uppercase tracking-wider text-center">Status</th>
                                <th className="px-6 py-4 text-xs font-bold text-gray-400 uppercase tracking-wider text-right">Actions</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-50">
                            {loading ? (
                                <tr>
                                    <td colSpan="5" className="px-6 py-20 text-center">
                                        <div className="flex flex-col items-center gap-2">
                                            <Loader2 className="w-10 h-10 animate-spin text-black" />
                                            <p className="text-gray-400 font-medium">Loading banners...</p>
                                        </div>
                                    </td>
                                </tr>
                            ) : banners.length === 0 ? (
                                <tr>
                                    <td colSpan="5" className="px-6 py-20 text-center">
                                        <div className="flex flex-col items-center gap-3">
                                            <div className="w-16 h-16 bg-gray-100 rounded-full flex items-center justify-center text-gray-400">
                                                <ImageIcon size={32} />
                                            </div>
                                            <p className="text-gray-400 font-medium text-lg">No banners found</p>
                                            <button
                                                onClick={() => setIsModalOpen(true)}
                                                className="text-black font-bold hover:underline"
                                            >
                                                Create your first banner
                                            </button>
                                        </div>
                                    </td>
                                </tr>
                            ) : (
                                banners.map((banner) => (
                                    <tr key={banner._id} className="hover:bg-gray-50/50 transition-colors group">
                                        <td className="px-6 py-4 whitespace-nowrap">
                                            <div className="w-32 h-16 rounded-xl overflow-hidden bg-gray-100 border border-gray-100">
                                                <img
                                                    src={banner.imageUrl}
                                                    alt={banner.title}
                                                    className="w-full h-full object-cover"
                                                />
                                            </div>
                                        </td>
                                        <td className="px-6 py-4">
                                            <div className="flex flex-col">
                                                <span className="font-bold text-gray-900">{banner.title}</span>
                                                <span className="text-xs text-gray-400 flex items-center gap-1 mt-1">
                                                    <LinkIcon size={12} />
                                                    {banner.link ? banner.link : (banner.linkedItem?.propertyName ? `Linked to: ${banner.linkedItem.propertyName}` : 'No link set')}
                                                </span>
                                                <div className="flex flex-wrap gap-1.5 mt-2">
                                                    <span className="inline-flex px-2 py-0.5 rounded-full bg-gray-100 text-[10px] font-bold text-gray-500 w-fit uppercase">
                                                        {banner.type}
                                                    </span>
                                                    {!banner.mobileImageUrl && (
                                                        <span className="inline-flex px-2 py-0.5 rounded-full bg-amber-50 text-[10px] font-bold text-amber-600 w-fit uppercase">
                                                            No mobile image
                                                        </span>
                                                    )}
                                                </div>
                                            </div>
                                        </td>
                                        <td className="px-6 py-4 text-center">
                                            <span className="inline-flex items-center justify-center w-10 h-10 rounded-full bg-gray-100 font-black text-black">
                                                {banner.order}
                                            </span>
                                        </td>
                                        <td className="px-6 py-4 text-center">
                                            <button
                                                onClick={() => handleToggleStatus(banner)}
                                                className={`px-3 py-1 rounded-full text-xs font-bold transition-all ${banner.isActive
                                                        ? 'bg-green-100 text-green-600'
                                                        : 'bg-red-100 text-red-600'
                                                    }`}
                                            >
                                                {banner.isActive ? 'Active' : 'Inactive'}
                                            </button>
                                        </td>
                                        <td className="px-6 py-4 text-right">
                                            <div className="flex items-center justify-end gap-2">
                                                <button
                                                    onClick={() => openEditModal(banner)}
                                                    className="p-2 text-gray-400 hover:text-black hover:bg-gray-100 rounded-lg transition-all"
                                                    title="Edit"
                                                >
                                                    <Edit2 size={18} />
                                                </button>
                                                <button
                                                    onClick={() => handleDelete(banner._id)}
                                                    className="p-2 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-all"
                                                    title="Delete"
                                                >
                                                    <Trash2 size={18} />
                                                </button>
                                            </div>
                                        </td>
                                    </tr>
                                ))
                            )}
                        </tbody>
                    </table>
                </div>
            </div>
        </div>
    );
};

export default AdminBanners;
